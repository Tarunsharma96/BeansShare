const INTERRUPTED = 'The upload was interrupted. Check your connection and try again.';

/** Calls the site's own API. Errors carry a message that can be shown as it is. */
async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  } catch {
    throw new Error(INTERRUPTED);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error ?? `The upload failed (error ${res.status}). Try again.`);
    error.status = res.status;
    error.final = res.status < 500; // the file or request was refused, so retrying can't help
    throw error;
  }
  return data;
}

function sendPart(url, blob, onProgress, signal) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest(); // fetch can't report upload progress
    request.open('PUT', url);
    request.upload.onprogress = (event) => onProgress(event.loaded);
    request.onload = () => (request.status === 200 ? resolve() : reject(new Error(`Storage answered ${request.status}`)));
    request.onerror = () => reject(new Error('Network error'));
    request.onabort = () => reject(new Error('Cancelled'));
    signal.addEventListener('abort', () => request.abort());
    request.send(blob);
  });
}

/** Sends the file in parts, four at a time, retrying each part up to five times. */
async function sendParts(file, partSize, urls, onProgress, signal) {
  const sent = urls.map(() => 0);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (next < urls.length && !failed) {
      const index = next++;
      const blob = file.slice(index * partSize, (index + 1) * partSize, 'application/octet-stream');
      const report = (bytes) => {
        sent[index] = Math.min(bytes, blob.size);
        onProgress(sent.reduce((a, b) => a + b));
      };
      for (let attempt = 0; ; attempt++) {
        try {
          await sendPart(urls[index], blob, report, signal);
          report(blob.size);
          break;
        } catch {
          report(0);
          if (failed || signal.aborted || attempt === 5) {
            failed = true;
            throw new Error(INTERRUPTED);
          }
          await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
}

function fileSize(bytes) {
  const mb = bytes / 2 ** 20;
  return mb < 1 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${Number(mb.toFixed(1))} MB`;
}

const box = document.querySelector('.uploader');
if (box) {
  const $ = (selector) => box.querySelector(selector);
  const input = $('input[type=file]');
  let file;
  const form = $('form');
  const formError = $('#form-error');
  const adminField = $('#admin-password');
  let state = 'idle';
  let running; // the AbortController of the current upload

  /** Shows one state of the box. The markup lists the states each part belongs to. */
  const show = (next) => {
    state = next;
    for (const part of box.querySelectorAll('[data-state]')) part.hidden = !part.dataset.state.split(' ').includes(next);
  };

  const fail = (message, canRetry) => {
    $('.message').textContent = message;
    $('[data-action=retry]').hidden = !canRetry;
    show('failed');
  };

  const progress = (percent) => {
    $('progress').value = percent;
    $('.status').textContent = percent < 100 ? `Uploading, ${percent}%` : 'Reading app details…';
  };

  /** Brings the build list under the box up to date, on the dashboard. */
  const refreshList = async () => {
    const list = document.querySelector('#build-list');
    if (!list) return;
    const text = await fetch('/builds').then((res) => res.text());
    const fresh = new DOMParser().parseFromString(text, 'text/html').querySelector('#build-list');
    if (!fresh) return;
    list.replaceWith(fresh);
    localDates(fresh);
    document.querySelector('#search')?.dispatchEvent(new Event('input', { bubbles: true })); // keep the search applied
  };

  /** Asks for the admin password only when the visitor isn't signed in. */
  const setAdmin = (value) => {
    box.dataset.admin = value ? 'yes' : 'no';
    $('.admin-field').hidden = value;
    adminField.disabled = value;
    adminField.value = '';
  };
  setAdmin(box.dataset.admin === 'yes');

  const showFormError = (message) => {
    formError.textContent = message;
    formError.hidden = !message;
  };

  const upload = async () => {
    const settings = Object.fromEntries(new FormData(form));
    const abort = new AbortController();
    running = abort;
    progress(0);
    show('uploading');
    let uploadId;
    try {
      const { id, partSize, parts } = await api('POST', '/api/uploads', { filename: file.name, size: file.size });
      uploadId = id;
      await sendParts(file, partSize, parts, (sent) => progress(Math.floor((sent / file.size) * 100)), abort.signal);
      abort.signal.throwIfAborted();
      progress(100);
      $('[data-action=cancel]').hidden = true; // too late to cancel
      const { url, link } = await api('POST', `/api/uploads/${id}/finish`, settings);
      $('.qr').src = `/b/${id}/qr.svg`;
      $('#upload-link').value = link;
      $('[data-copy]').dataset.copy = link;
      $('[data-manage]').href = url;
      $('.password-note').hidden = !settings.password;
      form.reset();
      show('done');
      refreshList().catch(() => {});
    } catch (err) {
      if (uploadId) fetch(`/api/uploads/${uploadId}`, { method: 'DELETE' }).catch(() => {});
      if (abort.signal.aborted) return;
      if (err.status !== 401) return fail(err.message, !err.final);
      setAdmin(false); // the session ran out: ask again, keeping what was filled in
      showFormError('You’ve been signed out. Enter the admin password to continue.');
      show('settings');
    } finally {
      $('[data-action=cancel]').hidden = false;
    }
  };

  const reset = () => {
    running?.abort();
    input.value = '';
    form.reset();
    showFormError('');
    show('idle');
  };

  // On the dashboard, the box stays closed until it's needed.
  const toggle = document.querySelector('#upload-toggle');
  const open = (value) => {
    if (!toggle) return;
    document.querySelector('#upload').hidden = !value;
    toggle.setAttribute('aria-expanded', value);
  };
  toggle?.addEventListener('click', () => open(toggle.getAttribute('aria-expanded') !== 'true'));

  const choose = (chosen) => {
    if (!chosen || state === 'uploading') return;
    open(true);
    file = chosen;
    const type = file.name.match(/\.(apk|ipa)$/i)?.[1].toLowerCase();
    $('.file-name').textContent = file.name;
    $('.file-size').textContent = fileSize(file.size);
    for (const mark of box.querySelectorAll('[data-mark]')) mark.hidden = mark.dataset.mark !== (type ?? 'other');
    if (!type) return fail('Choose a file that ends in .apk or .ipa.', false);
    if (file.size > Number(box.dataset.max)) return fail(`This file is over the ${fileSize(Number(box.dataset.max))} limit.`, false);
    showFormError('');
    show('settings');
    $('#notes').focus({ preventScroll: true });
  };

  const signIn = async () => {
    const button = $('form .primary');
    button.disabled = true;
    const res = await fetch('/login', { method: 'POST', body: new URLSearchParams({ password: adminField.value }) }).catch(() => null);
    button.disabled = false;
    if (res?.ok) {
      setAdmin(true);
      const logIn = document.querySelector('#log-in');
      if (logIn) Object.assign(logIn, { href: '/builds', textContent: 'Dashboard' });
      return true;
    }
    showFormError(
      res?.status === 401 ? 'That admin password isn’t right.' : res?.status === 429 ? 'Too many tries. Wait 15 minutes and try again.' : 'Couldn’t sign in. Check your connection and try again.',
    );
    return false;
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showFormError('');
    if (box.dataset.admin === 'yes' || (await signIn())) upload();
  });

  input.addEventListener('change', () => choose(input.files[0]));
  box.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'retry') upload();
    else if (action) reset();
  });

  // Accept drops anywhere, so a near miss doesn't navigate away to the file.
  const highlight = (value) => $('.drop').classList.toggle('over', value);
  addEventListener('dragover', (event) => {
    event.preventDefault();
    highlight(true);
  });
  addEventListener('dragleave', (event) => {
    if (!event.relatedTarget) highlight(false);
  });
  addEventListener('drop', (event) => {
    event.preventDefault();
    highlight(false);
    if (!event.dataTransfer.files.length) return;
    choose(event.dataTransfer.files[0]);
    box.scrollIntoView({ block: 'center' });
  });
}

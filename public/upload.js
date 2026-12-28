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
  const form = $('form[data-state]');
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
    const text = await fetch('/admin').then((res) => res.text());
    const fresh = new DOMParser().parseFromString(text, 'text/html').querySelector('#build-list');
    if (!fresh) return;
    list.replaceWith(fresh);
    localDates(fresh);
    document.querySelector('#search')?.dispatchEvent(new Event('input', { bubbles: true })); // keep the search applied
  };

  // The screen a visitor gets after uploading. The admin has another one.
  let ready;
  const showReady = (build) => {
    ready = build;
    const days = Math.ceil((build.ends - Date.now()) / (24 * 60 * 60 * 1000));
    $('.expiry strong').textContent = new Date(build.ends).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    $('.days').textContent = `Expires in ${days} ${days === 1 ? 'day' : 'days'}`;
    $('.days').classList.toggle('few', days <= 3);
    if (emailForm) clearEmail();
    if (tabs.length) selectTab(tabs[0]);
  };
  const tabs = [...box.querySelectorAll('[role=tab]')];
  const selectTab = (chosen) => {
    for (const tab of tabs) {
      tab.setAttribute('aria-selected', tab === chosen);
      tab.tabIndex = tab === chosen ? 0 : -1;
      $(`#${tab.getAttribute('aria-controls')}`).hidden = tab !== chosen;
    }
  };
  for (const tab of tabs) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const other = tabs.find((each) => each !== tab); // there are two
      selectTab(other);
      other.focus();
    });
  }

  // Emailing testers. Each address becomes a chip once a comma, a space or Enter follows it.
  const emailForm = $('form#share-email');
  const addressInput = $('#tester-emails');
  let addresses = [];
  const showProblem = (problem) => {
    $('#email-error').hidden = !problem;
    $('#email-error span').textContent = problem;
  };
  /** Shows the card for a sent link, or hides it if there's nothing to say. It goes away by itself unless `stay` is set. */
  let sentTimer;
  const showSent = (text, stay) => {
    const card = $('.sent');
    clearTimeout(sentTimer);
    card.classList.remove('leaving');
    card.hidden = !text;
    card.querySelector('p').textContent = text;
    if (!text || stay) return;
    sentTimer = setTimeout(() => {
      card.classList.add('leaving');
      sentTimer = setTimeout(() => showSent(''), 400); // as long as the animation
    }, 6000);
  };
  const showAddresses = () => {
    $('.address-box ul').replaceChildren(...addresses.map((address) => {
      const chip = document.createElement('li');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remove ${address}`);
      remove.addEventListener('click', () => {
        addresses = addresses.filter((each) => each !== address);
        showAddresses();
        addressInput.focus();
      });
      chip.append(address, remove);
      return chip;
    }));
  };
  /** Turns what's typed into chips. Anything that isn't an address stays in the box. Returns whether all were. */
  const addTyped = () => {
    const parts = addressInput.value.split(/[\s,;]+/).filter(Boolean);
    const good = parts.filter((part) => /^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/.test(part));
    const wrong = parts.filter((part) => !good.includes(part));
    addresses = [...new Set([...addresses, ...good.map((address) => address.toLowerCase())])];
    addressInput.value = wrong.join(' ');
    showAddresses();
    showProblem(wrong.length ? `“${wrong[0]}” isn’t a complete email address.` : '');
    return !wrong.length;
  };
  const clearEmail = () => {
    addresses = [];
    emailForm.reset();
    showAddresses();
    showProblem('');
    showSent('');
  };
  if (emailForm) {
    addressInput.addEventListener('input', () => {
      showSent('');
      showProblem('');
      if (/[\s,;]/.test(addressInput.value)) addTyped();
    });
    addressInput.addEventListener('change', addTyped);
    addressInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && addressInput.value.trim()) {
        event.preventDefault();
        addTyped();
      } else if (event.key === 'Backspace' && !addressInput.value) {
        addresses.pop();
        showAddresses();
      }
    });
    $('.address-box').addEventListener('click', (event) => event.target === event.currentTarget && addressInput.focus());
    emailForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!addTyped()) return addressInput.focus();
      const button = emailForm.querySelector('.primary');
      const { id, emailKey } = ready;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      showSent('');
      const shown = new Promise((resolve) => setTimeout(resolve, 900)); // long enough to see it, even on a fast connection
      try {
        const { sent } = await api('POST', `/api/builds/${id}/email`, { key: emailKey, emails: addresses, message: $('#tester-message').value });
        await shown;
        const missed = addresses.length - sent;
        const to = addresses.length === 1 ? addresses[0] : `${sent} ${sent === 1 ? 'person' : 'people'}`;
        clearEmail();
        showSent(`Your app installation link has been sent to ${to}.${missed ? ` ${missed} couldn’t be reached.` : ''}`, missed > 0);
      } catch (err) {
        showProblem(err.message === INTERRUPTED ? 'Check your connection and try again.' : err.message);
      } finally {
        button.disabled = false;
        button.removeAttribute('aria-busy');
      }
    });
  }

  const upload = async () => {
    const fields = new FormData(form);
    const settings = { ...Object.fromEntries(fields), teams: fields.getAll('teams'), ticket_link: fields.getAll('ticket_link'), ticket_name: fields.getAll('ticket_name') };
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
      const { url, link, emailed, emailKey, ends } = await api('POST', `/api/uploads/${id}/finish`, settings);
      $('.qr').src = `/b/${id}/qr.svg`;
      $('#upload-link').value = link;
      $('[data-copy]').dataset.copy = link;
      $('[data-manage]').href = url;
      $('.password-note').hidden = !settings.password;
      const note = $('.emailed'); // only the admin has it
      if (note) {
        note.hidden = emailed === undefined;
        note.textContent = emailed ? `Emailed to ${emailed} ${emailed === 1 ? 'person' : 'people'}.` : 'The email couldn’t be sent, so share the link yourself. Send a test from the Tester Teams page to find out why.';
      }
      if ($('.ready')) showReady({ id, emailKey, ends });
      form.reset();
      show('done');
      refreshList().catch(() => {});
    } catch (err) {
      if (uploadId) fetch(`/api/uploads/${uploadId}`, { method: 'DELETE' }).catch(() => {});
      if (abort.signal.aborted) return;
      fail(err.message, !err.final);
    } finally {
      $('[data-action=cancel]').hidden = false;
    }
  };

  const reset = () => {
    running?.abort();
    input.value = '';
    form.reset();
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
    for (const tag of box.querySelectorAll('[data-type]')) tag.toggleAttribute('data-on', tag.dataset.type === type); // the other one is faded
    if (!type) return fail('Choose a file that ends in .apk or .ipa.', false);
    if (file.size > Number(box.dataset.max)) return fail(`This file is over the ${fileSize(Number(box.dataset.max))} limit.`, false);
    show('settings');
    $('#notes').focus({ preventScroll: true });
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    upload();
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

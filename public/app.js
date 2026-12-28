/** Shows dates in the viewer's own language and time zone. */
function localDates(root) {
  for (const time of root.querySelectorAll('time')) {
    const date = new Date(time.dateTime);
    time.textContent = date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    if ('clock' in time.dataset) time.textContent += ` ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
    time.title = date.toLocaleString();
  }
}
localDates(document);

const menu = document.querySelector('.menu-button');
if (menu) {
  const nav = document.querySelector('#site-nav');
  const open = (value) => {
    menu.setAttribute('aria-expanded', value);
    nav.classList.toggle('open', value);
  };
  menu.addEventListener('click', () => open(menu.getAttribute('aria-expanded') !== 'true'));
  nav.addEventListener('click', () => open(false));
  addEventListener('keydown', (event) => event.key === 'Escape' && open(false));
}

// On the right kind of phone, show how to install.
const install = document.querySelector('.install');
if (install) {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const device = ios ? 'ios' : /Android/.test(ua) ? 'android' : 'other';
  if (device === install.dataset.platform) install.classList.add('phone');
}

// Listens on the document, because the upload box adds links later.
document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-copy]');
  if (!button) return;
  const label = button.querySelector('span') ?? button; // keeps the icons, if it has them
  button.dataset.idle ??= label.textContent;
  try {
    await navigator.clipboard.writeText(button.dataset.copy);
  } catch {
    // The clipboard API needs HTTPS or localhost.
    const field = document.createElement('textarea');
    field.value = button.dataset.copy;
    button.after(field);
    field.select();
    document.execCommand('copy');
    field.remove();
    button.focus();
  }
  label.textContent = 'Copied';
  button.classList.add('copied');
  setTimeout(() => {
    label.textContent = button.dataset.idle;
    button.classList.remove('copied');
  }, 2000);
});

/** Shows or hides what's typed in a password field. */
function reveal(button, visible) {
  button.previousElementSibling.type = visible ? 'text' : 'password';
  button.title = visible ? 'Hide password' : 'Show password';
  button.setAttribute('aria-label', button.title);
}
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-reveal]');
  if (button) reveal(button, button.previousElementSibling.type === 'password');
});
document.addEventListener('reset', (event) => {
  for (const button of event.target.querySelectorAll('[data-reveal]')) reveal(button, false);
});

// The - and + buttons around a number.
function showSteps(input) {
  const box = input.closest('.stepper');
  const days = Number(input.value);
  box.querySelector('span').textContent = days === 1 ? 'Day' : 'Days';
  box.querySelector('[data-step="-1"]').disabled = days <= input.min;
  box.querySelector('[data-step="1"]').disabled = days >= input.max;
}
document.querySelectorAll('.stepper input').forEach(showSteps);
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-step]');
  if (!button) return;
  const input = button.closest('.stepper').querySelector('input');
  input.value = Math.min(input.max, Math.max(input.min, Math.round(Number(input.value)) + Number(button.dataset.step)));
  showSteps(input);
});
document.addEventListener('input', (event) => {
  if (event.target.closest('.stepper')) showSteps(event.target);
});
document.addEventListener('reset', (event) => {
  setTimeout(() => event.target.querySelectorAll('.stepper input').forEach(showSteps)); // once the form has its first values back
});

// A switch or a choice shows the fields it needs. Hidden fields are disabled, so they aren't required or sent.
function showFields(input) {
  const fields = document.getElementById(input.dataset.shows);
  fields.hidden = !input.checked;
  for (const field of fields.querySelectorAll('input')) field.disabled = !input.checked;
}
document.addEventListener('change', (event) => {
  event.target.form?.querySelectorAll('[data-shows]').forEach(showFields); // all of them: choosing one hides another's
  if (event.target.dataset.shows && event.target.checked) document.getElementById(event.target.dataset.shows).querySelector('input').focus();
});
document.addEventListener('reset', (event) => {
  setTimeout(() => event.target.querySelectorAll('[data-shows]').forEach(showFields)); // once the form has its first values back
});

// Basecamp tickets: each has its own box, and Enter opens the next one.
function addTicket(row) {
  const rows = row.parentElement;
  const empty = [...rows.children].find((each) => each !== row && !each.querySelector('input').value);
  if (empty || rows.children.length >= Number(rows.dataset.max)) return empty;
  const next = row.cloneNode(true);
  next.dataset.added = '';
  for (const input of next.querySelectorAll('input')) {
    input.removeAttribute('id');
    input.removeAttribute('value');
    input.value = '';
    input.required = false;
  }
  rows.append(next);
  return next;
}
document.addEventListener('keydown', (event) => {
  const row = event.target.closest?.('.ticket-row');
  if (event.key !== 'Enter' || event.isComposing || !row || event.target.tagName !== 'INPUT') return;
  event.preventDefault(); // it would send the whole form
  const link = row.querySelector('input');
  if (!link.value.trim()) link.focus();
  else if (link.reportValidity()) addTicket(row)?.querySelector('input').focus();
});
document.addEventListener('input', (event) => {
  const row = event.target.closest?.('.ticket-row');
  if (row) row.querySelector('[name=ticket_link]').required = row.querySelector('[name=ticket_name]').value.trim() !== ''; // a name needs its link
});
document.addEventListener('paste', (event) => {
  const lines = event.target.name === 'ticket_link' ? event.clipboardData.getData('text').split(/\s+/).filter(Boolean) : [];
  if (lines.length < 2) return;
  event.preventDefault(); // several links at once get a box each
  let row = event.target.closest('.ticket-row');
  for (const line of lines) {
    if (!row) break;
    row.querySelector('input').value = line;
    row = addTicket(row);
  }
  row?.querySelector('input').focus();
});
document.addEventListener('click', (event) => {
  const row = event.target.closest('[data-remove-ticket]')?.closest('.ticket-row');
  if (!row) return;
  const rows = row.parentElement;
  if (rows.children.length > 1) row.remove();
  else for (const input of row.querySelectorAll('input')) Object.assign(input, { value: '', required: false });
  addTicket(rows.lastElementChild);
  rows.querySelector('input').id = 'ticket'; // what the label points to
  rows.lastElementChild.querySelector('input').focus();
});
document.addEventListener('reset', (event) => {
  event.target.querySelectorAll('.ticket-row[data-added]').forEach((row) => row.remove());
  event.target.querySelectorAll('.ticket-row input').forEach((input) => (input.required = false));
});

// Shows or hides the form a button controls, ready to type in.
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-toggle]');
  if (!button) return;
  const form = document.getElementById(button.dataset.toggle);
  form.hidden = !form.hidden;
  button.setAttribute('aria-expanded', !form.hidden);
  if (form.hidden) form.reset();
  else form.querySelector('input').select();
});

// The question is on the button if there are several, or else on the form.
document.addEventListener('submit', (event) => {
  const question = event.submitter?.dataset.confirm ?? event.target.dataset.confirm;
  if (question && !confirm(question)) event.preventDefault();
});

/** Matches the bar above the build list to the ticked rows. */
function updatePicked() {
  const all = document.querySelector('#pick-all');
  if (!all) return;
  const boxes = [...document.querySelectorAll('.builds tr:not([hidden]) [name=id]')];
  const picked = boxes.filter((box) => box.checked);
  all.checked = boxes.length > 0 && picked.length === boxes.length;
  all.indeterminate = picked.length > 0 && !all.checked;
  document.querySelector('#picked').textContent = picked.length ? `${picked.length} selected` : '';
  const button = document.querySelector('#delete-picked');
  button.disabled = !picked.length;
  const names = picked.slice(0, 5).map((box) => `• ${box.dataset.name}`);
  if (picked.length > 5) names.push(`and ${picked.length - 5} more`);
  button.dataset.confirm = `Delete ${picked.length === 1 ? 'this build' : `these ${picked.length} builds`}? The files and their links are removed for good.\n\n${names.join('\n')}`;
}
document.addEventListener('change', (event) => {
  if (event.target.id === 'pick-all') {
    for (const box of document.querySelectorAll('.builds tr:not([hidden]) [name=id]')) box.checked = event.target.checked;
  }
  if (event.target.closest('#builds-form')) updatePicked();
});

// Anywhere on a row opens the build, apart from its own buttons and links.
document.addEventListener('click', (event) => {
  const row = event.target.closest('.builds tbody tr');
  if (!row || event.target.closest('a, button, input, label') || String(getSelection())) return;
  const { href } = row.querySelector('.name');
  if (event.metaKey || event.ctrlKey) open(href, '_blank', 'noopener');
  else location.assign(href);
});

// Say it once, not again after a reload.
if (document.querySelector('#deleted')) history.replaceState(null, '', location.pathname);

// What's chosen above the list, kept when an upload refreshes it.
let chosen = ''; // android, ios or expired
let label = '';
let sort = 'newest';

const inChip = (row) => (chosen === 'expired' ? row.dataset.ends <= Date.now() : !chosen || row.dataset.platform === chosen);

// Expired links go last when sorting by what ends soonest.
const endsAt = (row) => (row.dataset.ends > Date.now() ? Number(row.dataset.ends) : Infinity);
const ORDER = {
  newest: () => 0,
  ending: (a, b) => (endsAt(a) === endsAt(b) ? 0 : endsAt(a) - endsAt(b)),
  downloads: (a, b) => b.dataset.downloads - a.dataset.downloads,
};
function sortBuilds() {
  const rows = [...document.querySelectorAll('.builds tbody tr')];
  rows.sort((a, b) => ORDER[sort](a, b) || b.dataset.created - a.dataset.created);
  document.querySelector('.builds tbody').append(...rows);
}

/** Shows the builds that match the chosen chip, the chosen label and the search. */
function filterBuilds() {
  const query = (document.querySelector('#search')?.value ?? '').trim().toLowerCase(); // no search box until the page has loaded with builds
  const menu = document.querySelector('#label-filter');
  if (menu) menu.value = label;
  if (menu?.selectedIndex === -1) menu.value = '';
  label = menu?.value ?? ''; // the last build with this label may be gone
  document.querySelector('#sort').value = sort;
  let shown = 0;
  for (const row of document.querySelectorAll('.builds tbody tr')) {
    row.hidden = !row.textContent.toLowerCase().includes(query) || !inChip(row) || (label !== '' && ![`type:${row.dataset.type}`, `tag:${row.dataset.tag}`, `client:${row.dataset.client}`].includes(label));
    if (!row.hidden) shown++;
    else row.querySelector('[name=id]').checked = false; // never delete what can't be seen
  }
  for (const chip of document.querySelectorAll('[data-filter]')) chip.setAttribute('aria-pressed', chip.dataset.filter === chosen);
  updatePicked();
  document.querySelector('#builds-form').hidden = shown === 0;
  document.querySelector('#no-match').hidden = shown > 0;
}
document.addEventListener('input', (event) => {
  if (event.target.id === 'label-filter') label = event.target.value;
  if (event.target.id === 'sort') sort = event.target.value;
  if (!['search', 'label-filter', 'sort'].includes(event.target.id)) return;
  sortBuilds();
  filterBuilds();
});

// The QR code of a build in the list.
document.addEventListener('click', (event) => {
  const dialog = document.querySelector('#qr');
  const button = event.target.closest('[data-qr]');
  if (button) {
    dialog.querySelector('h2').textContent = button.dataset.title;
    dialog.querySelector('img').src = button.dataset.qr;
    dialog.querySelector('p').textContent = button.dataset.note;
    dialog.querySelector('[data-copy]').dataset.copy = button.dataset.link;
    dialog.showModal();
  } else if (event.target === dialog || event.target.closest('[data-close]')) dialog.close(); // outside it, or Close
});
document.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-filter]');
  if (!chip) return;
  chosen = chip.dataset.filter;
  filterBuilds();
});

// Shows every expired build, whatever was chosen before.
document.addEventListener('click', (event) => {
  if (!event.target.closest('[data-review]')) return;
  chosen = 'expired';
  label = '';
  document.querySelector('#search').value = '';
  filterBuilds();
  const chip = document.querySelector('[data-filter=expired]');
  chip.focus({ preventScroll: true });
  chip.scrollIntoView({ block: 'start' });
});

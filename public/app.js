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

// Basecamp tickets: Enter turns what's in a box into a link, and opens the next box.
const ticketInput = (row) => row.querySelector('[name=ticket_link]');
function checkTicket(row) {
  const input = ticketInput(row);
  input.setCustomValidity(input.validity.patternMismatch ? input.dataset.help : '');
  return input.validity.valid;
}
/** Shows a ticket as a link once its address is right, or else as a box to type in. */
function showTicket(row) {
  const input = ticketInput(row);
  const link = row.querySelector('a');
  const address = input.value.trim();
  const done = checkTicket(row) && address !== '';
  if (done) {
    link.href = /^https:/.test(address) ? address : `https://${address}`; // checkTicket allows only Basecamp
    link.textContent = row.querySelector('[name=ticket_name]').value || address; // the title it was copied with
  }
  link.hidden = !done;
  input.hidden = done;
}
function clearTicket(row) {
  for (const input of row.querySelectorAll('input')) input.value = '';
  showTicket(row);
}
/** The empty box after the others, which is added if there's room. */
function nextTicket(rows) {
  const empty = [...rows.children].find((row) => !ticketInput(row).value);
  if (empty || rows.children.length >= Number(rows.dataset.max)) return empty;
  const row = rows.lastElementChild.cloneNode(true);
  for (const input of row.querySelectorAll('input')) {
    input.removeAttribute('id');
    input.removeAttribute('value');
  }
  clearTicket(row);
  rows.append(row);
  return row;
}
document.addEventListener('keydown', (event) => {
  const row = event.target.closest?.('.ticket-row');
  if (event.key !== 'Enter' || event.isComposing || !row || event.target.tagName !== 'INPUT') return;
  event.preventDefault(); // it would send the whole form
  const input = ticketInput(row);
  checkTicket(row);
  if (!input.reportValidity() || !input.value.trim()) return;
  const next = nextTicket(row.parentElement);
  showTicket(row);
  (next ? ticketInput(next) : row.querySelector('a')).focus();
});
document.addEventListener('input', (event) => {
  const row = event.target.closest?.('.ticket-row');
  if (row) checkTicket(row);
});
document.addEventListener('change', (event) => {
  if (event.target.name === 'ticket_link') showTicket(event.target.closest('.ticket-row')); // they left the box
});
/** The tickets in what was copied. A title copied from Basecamp can have its link behind it, in the HTML. */
function copiedTickets(data, input) {
  const isTicket = (text) => new RegExp(`^(?:${input.pattern})$`).test(text);
  const tidy = (text) => text.replace(/\s+/g, ' ').trim().replace(/\s*[:,–-]$/, '');
  const found = new Map(); // each ticket once
  const add = (url, name) => found.has(url) || found.set(url, { url, name: isTicket(name) ? '' : name });
  const page = new DOMParser().parseFromString(data.getData('text/html'), 'text/html'); // it isn't shown, and its scripts don't run
  for (const link of page.querySelectorAll('a[href]')) {
    const name = tidy(link.textContent);
    if (name && isTicket(link.getAttribute('href'))) add(link.getAttribute('href').trim(), name);
  }
  if (!found.size) {
    for (const line of data.getData('text').split('\n')) {
      const words = line.split(/\s+/).filter(Boolean);
      const links = words.filter(isTicket);
      for (const url of links) add(url, links.length === 1 ? tidy(words.filter((word) => word !== url).join(' ')) : '');
    }
  }
  return [...found.values()];
}
document.addEventListener('paste', (event) => {
  const input = event.target;
  if (input.name !== 'ticket_link' || input.selectionEnd - input.selectionStart < input.value.length) return; // it's added to what's there
  const text = event.clipboardData.getData('text').trim();
  const tickets = copiedTickets(event.clipboardData, input);
  if (tickets.length ? tickets.length === 1 && !tickets[0].name : !/\s/.test(text)) return; // one plain address or word goes in as usual
  event.preventDefault();
  const rows = input.closest('.ticket-rows');
  let row = input.closest('.ticket-row');
  if (!tickets.length) {
    input.value = text.replace(/\s+/g, ' '); // only a title, so ask for its link
    checkTicket(row);
    input.reportValidity();
    return input.select(); // ready to paste over
  }
  for (const { url, name } of tickets) {
    if (!row) break;
    ticketInput(row).value = url;
    row.querySelector('[name=ticket_name]').value = name;
    showTicket(row);
    row = nextTicket(rows);
  }
  if (row) ticketInput(row).focus();
});
document.addEventListener('click', (event) => {
  const row = event.target.closest('[data-remove-ticket]')?.closest('.ticket-row');
  if (!row) return;
  const rows = row.parentElement;
  if (rows.children.length > 1) row.remove();
  else clearTicket(row);
  const next = nextTicket(rows);
  ticketInput(rows.firstElementChild).id = 'ticket'; // what the label points to
  if (next) ticketInput(next).focus();
});
document.addEventListener('reset', (event) => {
  const [first, ...others] = event.target.querySelectorAll('.ticket-row'); // only the upload form is reset, and it starts empty
  if (!first) return;
  others.forEach((row) => row.remove());
  ticketInput(first).id = 'ticket';
  setTimeout(() => clearTicket(first)); // once the form has its first values back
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
let uploader = '';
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

/** Puts a menu back to what was chosen, or to everything if that's gone with the last build it was for. */
function keepChoice(menu, value) {
  if (!menu) return '';
  menu.value = value;
  if (menu.selectedIndex === -1) menu.value = '';
  return menu.value;
}

/** Shows the builds that match the chosen chip, uploader and label, and the search. */
function filterBuilds() {
  const query = (document.querySelector('#search')?.value ?? '').trim().toLowerCase(); // no search box until the page has loaded with builds
  label = keepChoice(document.querySelector('#label-filter'), label);
  uploader = keepChoice(document.querySelector('#uploader-filter'), uploader);
  document.querySelector('#sort').value = sort;
  let shown = 0;
  for (const row of document.querySelectorAll('.builds tbody tr')) {
    row.hidden = !row.textContent.toLowerCase().includes(query) || !inChip(row) || (uploader !== '' && row.dataset.by !== uploader) || (label !== '' && ![`type:${row.dataset.type}`, `tag:${row.dataset.tag}`, `client:${row.dataset.client}`].includes(label));
    if (!row.hidden) shown++;
    else if (row.querySelector('[name=id]')) row.querySelector('[name=id]').checked = false; // never delete what can't be seen
  }
  for (const chip of document.querySelectorAll('[data-filter]')) chip.setAttribute('aria-pressed', chip.dataset.filter === chosen);
  updatePicked();
  document.querySelector('#builds-form').hidden = shown === 0;
  document.querySelector('#no-match').hidden = shown > 0;
}
document.addEventListener('input', (event) => {
  if (event.target.id === 'label-filter') label = event.target.value;
  if (event.target.id === 'uploader-filter') uploader = event.target.value;
  if (event.target.id === 'sort') sort = event.target.value;
  if (!['search', 'label-filter', 'uploader-filter', 'sort'].includes(event.target.id)) return;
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
  uploader = '';
  document.querySelector('#search').value = '';
  filterBuilds();
  const chip = document.querySelector('[data-filter=expired]');
  chip.focus({ preventScroll: true });
  chip.scrollIntoView({ block: 'start' });
});

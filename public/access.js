// The People and Permissions pages: every change is saved as it's made, and undone on the page if that fails.
// Also adds people and gets the links they choose a password with.
const status = document.querySelector('.saved');

let hiding;
function say(text, failed = false) {
  clearTimeout(hiding);
  if (!failed) hiding = setTimeout(() => (status.hidden = true), 4000); // a problem stays until the next change
  status.textContent = text;
  status.classList.toggle('failed', failed);
  status.hidden = false;
}

async function save(address, fields) {
  const res = await fetch(address, { method: 'POST', body: new URLSearchParams(fields), headers: { accept: 'application/json' }, redirect: 'manual' });
  if (res.ok) return res.status === 204 ? null : res.json();
  if (res.type === 'opaqueredirect') throw new Error('You’re no longer signed in. Reload the page.');
  const { error } = await res.json().catch(() => ({}));
  throw new Error(error ?? 'That wasn’t saved. Try again.');
}

const reason = (err) => (err instanceof TypeError ? 'That wasn’t saved. Check your connection and try again.' : err.message);

/** Matches a role's card to its switches. */
function countPermissions(role) {
  const on = document.querySelectorAll(`[data-permission][data-role="${role}"]:checked`).length;
  const card = document.querySelector(`[data-role-card="${role}"]`);
  card.querySelector('.count b').textContent = on;
  const bar = card.querySelector('progress');
  bar.value = on;
  card.querySelector('.enabled b').textContent = Math.round((on / bar.max) * 100);
}

/** Moves a person's card to their new role, in order of name, and counts both roles again. */
function showRole(card, role) {
  card.classList.replace(`role-${card.dataset.person}`, `role-${role}`);
  card.dataset.person = role;
  const nameOf = (each) => each.querySelector('strong').textContent;
  const list = document.querySelector(`[data-role-group="${role}"] .people`);
  list.insertBefore(card, [...list.children].find((each) => nameOf(each).localeCompare(nameOf(card)) > 0) ?? null);
  for (const group of document.querySelectorAll('[data-role-group]')) {
    const count = group.querySelectorAll('[data-person]').length;
    const number = group.querySelector('.number');
    number.firstChild.data = count;
    number.hidden = count === 0;
    number.querySelector('.sr').textContent = count === 1 ? ' person' : ' people';
    group.querySelector('.no-people').hidden = count > 0;
  }
  list.parentElement.open = true;
  rememberClosed();
  filterPeople();
}

document.addEventListener('change', async (event) => {
  const input = event.target;
  if (input.dataset.permission) {
    const { permission, role } = input.dataset;
    input.disabled = true; // one change at a time
    try {
      await save('/admin/permissions', { role, permission, on: input.checked ? '1' : '' });
      say(`Saved. ${input.parentElement.textContent.trim()} is ${input.checked ? 'on' : 'off'}.`);
    } catch (err) {
      input.checked = !input.checked;
      say(reason(err), true);
    }
    countPermissions(role);
    input.disabled = false;
    input.focus({ preventScroll: true });
  }
  if (input.dataset.roleOf) {
    const { roleOf: email, name } = input.dataset;
    const before = [...input.options].find((option) => option.defaultSelected);
    const chosen = input.selectedOptions[0];
    if (chosen.value === 'admin' && !confirm(`Make ${name} an Admin? They’ll be able to do everything, including changing people and permissions.`)) {
      input.value = before.value;
      return;
    }
    input.disabled = true;
    try {
      await save('/admin/people', { email, role: chosen.value });
      before.defaultSelected = false;
      chosen.defaultSelected = true;
      input.value = chosen.value;
      showRole(input.closest('[data-person]'), chosen.value);
      say(`Saved. ${name} is now ${chosen.value === 'admin' ? 'an' : 'a'} ${chosen.textContent}.`);
    } catch (err) {
      input.value = before.value;
      say(reason(err), true);
    }
    input.disabled = false;
    input.focus({ preventScroll: true });
    input.closest('[data-person]').scrollIntoView({ block: 'nearest' });
  }
});

// ---- The role sections ----

const CLOSED = 'people-closed';
const groups = document.querySelectorAll('[data-role-group]');
let shownStatus = ''; // everyone
let filtering = false;

function rememberClosed() {
  if (filtering) return; // a search opens sections only for as long as it lasts
  localStorage.setItem(CLOSED, [...groups].filter((group) => !group.querySelector('details').open).map((group) => group.dataset.roleGroup).join());
}
function restoreClosed() {
  const closed = (localStorage.getItem(CLOSED) ?? '').split(',');
  for (const group of groups) group.querySelector('details').open = !closed.includes(group.dataset.roleGroup);
}
if (groups.length) restoreClosed();
for (const group of groups) {
  group.querySelector('summary').addEventListener('click', () => setTimeout(rememberClosed)); // once it has opened or closed
}

/** Shows only matching people, and opens the sections they're in. */
function filterPeople() {
  const query = document.querySelector('#people-search').value.trim().toLowerCase();
  const before = filtering;
  filtering = Boolean(query || shownStatus);
  let shown = 0;
  for (const group of groups) {
    let matches = 0;
    for (const card of group.querySelectorAll('[data-person]')) {
      card.hidden = (shownStatus && card.dataset.status !== shownStatus) || !card.querySelector('.about').textContent.toLowerCase().includes(query);
      if (!card.hidden) matches++;
    }
    group.hidden = filtering && matches === 0;
    if (filtering && matches) group.querySelector('details').open = true;
    shown += matches;
  }
  if (before && !filtering) restoreClosed();
  document.querySelector('.role-groups').hidden = filtering && shown === 0;
  document.querySelector('#nobody').hidden = !filtering || shown > 0;
}
document.querySelector('#people-search')?.addEventListener('input', filterPeople);
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-show-status]');
  if (!button) return;
  shownStatus = button.dataset.showStatus;
  for (const each of document.querySelectorAll('[data-show-status]')) each.setAttribute('aria-pressed', each === button);
  const menu = button.closest('.more');
  menu.classList.toggle('on', Boolean(shownStatus));
  menu.open = false;
  menu.querySelector('summary').focus();
  filterPeople();
});

// ---- Adding people and password links ----

const addForm = document.querySelector('#add-person');
const addToggle = document.querySelector('#add-toggle');
function showAddForm(open) {
  addForm.hidden = !open;
  addToggle.setAttribute('aria-expanded', open);
  if (!open) return;
  addForm.scrollIntoView({ block: 'nearest' });
  addForm.querySelector('input').focus();
}
addToggle?.addEventListener('click', () => showAddForm(addForm.hidden));
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-add-role]');
  if (!button) return;
  addForm.querySelector(`[name=role][value="${button.dataset.addRole}"]`).checked = true;
  showAddForm(true);
});

const dialog = document.querySelector('#password-link');
/** Shows a link to pass on. */
function showLink(title, note, link) {
  dialog.querySelector('h2').textContent = title;
  dialog.querySelector('p').textContent = note;
  dialog.querySelector('input').value = link;
  dialog.querySelector('[data-copy]').dataset.copy = link;
  dialog.showModal();
}
dialog?.addEventListener('click', (event) => event.target === dialog && dialog.close());
dialog?.querySelector('input').addEventListener('focus', (event) => event.target.select());

const LASTS = { true: 'It works once and ends in 3 days.', false: 'It works once and ends in 1 hour.' };

addForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const error = addForm.querySelector('.error');
  const fields = new FormData(addForm, event.submitter);
  const buttons = addForm.querySelectorAll('button');
  error.hidden = true;
  for (const button of buttons) button.disabled = true;
  try {
    const { name, sent, problem, link } = await save('/admin/people/add', fields);
    if (sent) {
      sessionStorage.setItem('people-note', `${name} was added, and the invite is on its way.`);
      return location.reload();
    }
    showLink(`${name} was added`, `${problem ? `The invite couldn’t be emailed. ${problem} ` : ''}Send them this link so they can choose a password. ${LASTS.true}`, link);
    dialog.addEventListener('close', () => location.reload(), { once: true });
  } catch (err) {
    error.textContent = reason(err);
    error.hidden = false;
    for (const button of buttons) button.disabled = false;
  }
});

document.addEventListener('click', async (event) => {
  for (const menu of document.querySelectorAll('.more[open]')) if (!menu.contains(event.target)) menu.open = false;
  const button = event.target.closest('[data-link]');
  if (!button) return;
  const { link: how, email, name } = button.dataset;
  button.disabled = true;
  try {
    const { link, invited } = await save('/admin/people/link', { email, how });
    if (link) showLink(invited ? `Invite link for ${name}` : `New password link for ${name}`, `Send this only to ${name}: whoever opens it can sign in as them. ${LASTS[invited]}`, link);
    else say(`Sent to ${email}.`);
  } catch (err) {
    say(reason(err), true);
  }
  button.disabled = false;
  const menu = button.closest('.more');
  if (menu) menu.open = false;
});
document.addEventListener('keydown', (event) => {
  const menu = event.key === 'Escape' && document.querySelector('.more[open]');
  if (!menu) return;
  menu.open = false;
  menu.querySelector('summary').focus();
});

const note = document.querySelector('.people-head') && sessionStorage.getItem('people-note');
if (note) {
  sessionStorage.removeItem('people-note');
  say(note);
}

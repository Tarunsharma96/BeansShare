// The People and Permissions pages: every change is saved as it's made, and undone on the page if that fails.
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
  if (res.ok) return;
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

/** Gives a person's card the colour of their new role, and counts the roles again. */
function showRole(card, role) {
  card.classList.replace(`role-${card.dataset.person}`, `role-${role}`);
  card.dataset.person = role;
  for (const button of document.querySelectorAll('[data-show-role]')) {
    const { showRole: each } = button.dataset;
    button.querySelector('span').textContent = document.querySelectorAll(each ? `[data-person="${each}"]` : '[data-person]').length;
  }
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
  }
});

let shownRole = ''; // everyone
function filterPeople() {
  const query = document.querySelector('#people-search').value.trim().toLowerCase();
  let shown = 0;
  for (const card of document.querySelectorAll('[data-person]')) {
    card.hidden = (shownRole && card.dataset.person !== shownRole) || !card.querySelector('.about').textContent.toLowerCase().includes(query);
    if (!card.hidden) shown++;
  }
  document.querySelector('.people').hidden = shown === 0;
  document.querySelector('#nobody').hidden = shown > 0;
}
document.querySelector('#people-search')?.addEventListener('input', filterPeople);
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-show-role]');
  if (!button) return;
  shownRole = button.dataset.showRole;
  for (const each of document.querySelectorAll('[data-show-role]')) each.setAttribute('aria-pressed', each === button);
  filterPeople();
});

import { secret, problem, MIN_PASSWORD } from './account-pages.js';
import { html } from './html.js';
import { icon, initials } from './icons.js';
import { page } from './layout.js';
import { ROLES } from './roles.js';

const SAVED = { name: 'Name saved', password: 'Password changed. You’ve been signed out everywhere else.' };
const saidSaved = (saved, form) => saved === form && html`<p class="success" role="status">${icon('success')} ${SAVED[form]}</p>`;

/** The name is kept whole, so everything after the first word goes in the second box. */
const splitName = (name) => name.match(/^(\S+)\s*(.*)$/).slice(1);

/** Someone's own account. `names` is what they typed, if it couldn't be saved. */
export const profilePage = (person, { who, saved, names: [first, last] = splitName(person.name), nameError, passwordError }) =>
  page('Your profile – BeansShare', html`
<div class="wrap profile">
  <h1 class="sr">Your profile</h1>
  <header class="card role-${who.role}">
    <span class="initials" aria-hidden="true">${initials(person.name)}</span>
    <div><p class="name">${person.name}</p><p>${person.email}</p><b>${ROLES[who.role]}</b></div>
  </header>
  <form class="card" method="post" action="/admin/profile/name">
    <h2>Your name</h2>
    <div class="pair">
      <div><label for="first-name">First name</label><input id="first-name" name="first_name" autocomplete="given-name" maxlength="40" required value="${first}"></div>
      <div><label for="last-name">Last name (optional)</label><input id="last-name" name="last_name" autocomplete="family-name" maxlength="79" value="${last}"></div>
    </div>
    ${problem(nameError)}
    <button class="primary">Save name</button>
    ${saidSaved(saved, 'name')}
  </form>
  ${person.password_hash
    ? html`<form class="card" method="post" action="/admin/profile/password">
    <h2>Change password</h2>
    <input class="sr" type="email" autocomplete="username" value="${person.email}" readonly tabindex="-1" aria-hidden="true">
    ${secret('current', 'Current password', { autocomplete: 'current-password' })}
    ${secret('password', 'New password', { autocomplete: 'new-password', limits: true })}
    <p class="hint">At least ${MIN_PASSWORD} characters. You’ll be signed out on your other devices.</p>
    ${secret('again', 'Confirm password', { autocomplete: 'new-password', limits: true })}
    ${problem(passwordError)}
    <button class="primary">Update password</button>
    ${saidSaved(saved, 'password')}
  </form>`
    : html`<section class="card"><h2>Password</h2><p>You sign in with Google, so you don’t have a password here. To sign in with your email too, <a href="/password">get a link to choose one</a>.</p></section>`}
  <p class="hint">Only an admin can change your email address or role.</p>
</div>`, { kind: 'app', who, current: '/admin/profile' });

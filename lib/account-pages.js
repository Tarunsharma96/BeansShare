import { config } from './config.js';
import { html } from './html.js';
import { googleMark, icon, logo } from './icons.js';
import { page } from './layout.js';
import { ROLES } from './roles.js';

// Signing in, and choosing a password.

export const MIN_PASSWORD = 8;
export const MAX_ACCOUNT_PASSWORD = 128;

/** What's wrong with a password someone chose, or null. */
export const passwordProblem = (password, again, email) =>
  password.length < MIN_PASSWORD ? `Use at least ${MIN_PASSWORD} characters.`
    : password.length > MAX_ACCOUNT_PASSWORD ? `Use up to ${MAX_ACCOUNT_PASSWORD} characters.`
      : password.toLowerCase() === email ? 'Use something other than your email address.'
        : password !== again ? 'The two passwords aren’t the same.' : null;

export const problem = (text) => text && html`<p class="error" role="alert">${icon('alert')} ${text}</p>`;

export const secret = (id, label, { autocomplete, focus, limits }) => html`<label for="${id}">${label}</label>
  <div class="secret">
    <input id="${id}" name="${id}" type="password" autocomplete="${autocomplete}" required${limits && html` minlength="${MIN_PASSWORD}" maxlength="${MAX_ACCOUNT_PASSWORD}"`}${focus && html` autofocus`}>
    <button type="button" data-reveal aria-label="Show password" title="Show password">${icon('eye')}${icon('eyeOff')}</button>
  </div>`;

/** At /login, for people with their own account. */
export const loginPage = ({ error, email } = {}) =>
  page('Sign in – BeansShare', html`
<div class="card box">
  ${logo}
  <h1>Sign in</h1>
  <p>Use the email address you were invited with.</p>
  <form method="post" action="/login">
    <label for="email">Email</label>
    <input id="email" name="email" type="email" autocomplete="username" maxlength="254" required value="${email}"${!email && html` autofocus`}>
    ${secret('password', 'Password', { autocomplete: 'current-password', focus: email })}
    ${problem(error)}
    <button class="primary wide">Sign in</button>
  </form>
  ${config.google && html`<a class="button google wide" href="/auth/google">${googleMark} Sign in with Google</a>`}
  <p class="forgot"><a href="/password">Forgot password?</a></p>
</div>`);

/** At /admin, for the shared admin password. */
export const adminLoginPage = ({ error } = {}) =>
  page('Admin sign in – BeansShare', html`
<div class="card box">
  ${logo}
  <h1>Admin sign in</h1>
  <p>Enter the admin password to manage builds.</p>
  <form method="post" action="/admin/login">
    ${secret('password', 'Admin password', { autocomplete: 'current-password', focus: true })}
    ${problem(error)}
    <button class="primary wide">Sign in</button>
  </form>
  <p class="forgot"><a href="/login">Sign in with your email instead</a></p>
</div>`);

/** Asks for a link to choose a new password. `sent` says the same whether or not there's such an account. */
export const forgotPage = ({ sent, error, canMail }) =>
  page('Forgot password – BeansShare', html`
<div class="card box">
  ${sent
    ? html`${icon('mailCheck')}
  <h1>Check your email</h1>
  <p>If that address has an account here, we’ve sent it a link to choose a new password. It works once, for 1 hour.</p>
  <p>Nothing after a few minutes? Look in your spam folder, or ask your admin for a new link.</p>
  <a class="button secondary wide" href="/login">Back to sign in</a>`
    : !canMail
      ? html`${icon('lock')}
  <h1>Forgot your password?</h1>
  <p>Ask your admin for a new password link. This site can’t send emails yet.</p>
  <a class="button secondary wide" href="/login">Back to sign in</a>`
      : html`${icon('lock')}
  <h1>Forgot your password?</h1>
  <p>Enter your email address and we’ll send you a link to choose a new one.</p>
  <form method="post" action="/password">
    <label for="email">Email</label>
    <input id="email" name="email" type="email" autocomplete="username" maxlength="254" required autofocus>
    ${problem(error)}
    <button class="primary wide">Send link</button>
  </form>
  <p class="forgot"><a href="/login">Back to sign in</a></p>`}
</div>`);

/** Opened from an emailed or copied link. `other` is who is signed in on this browser now, if anyone. */
export const passwordPage = (person, { token, error, other }) =>
  page('Choose a password – BeansShare', html`
<div class="card box">
  ${logo}
  <h1>${person.password_hash ? 'Choose a new password' : `Welcome, ${person.name}`}</h1>
  <p>${person.password_hash ? 'You’ll be signed out everywhere else.' : html`Choose a password to join BeansShare as ${person.role === 'admin' ? 'an' : 'a'} ${ROLES[person.role]}.`}</p>
  <form method="post" action="/password/${token}">
    <label for="email">Email</label>
    <input id="email" type="email" autocomplete="username" readonly value="${person.email}">
    ${secret('password', 'New password', { autocomplete: 'new-password', focus: true, limits: true })}
    <p class="hint">At least ${MIN_PASSWORD} characters</p>
    ${secret('again', 'Confirm password', { autocomplete: 'new-password', limits: true })}
    ${problem(error)}
    <button class="primary wide">${person.password_hash ? 'Reset Password' : 'Create Account'}</button>
  </form>
  ${other && html`<p class="hint">You’re signed in as ${other} in this browser. This signs you in as ${person.name} instead.</p>`}
</div>`);

export const deadLinkPage = () =>
  page('Link has ended – BeansShare', html`
<div class="card box">
  ${icon('timer')}
  <h1>This link no longer works</h1>
  <p>It has ended or was already used. If you’ve chosen a password, sign in with it. If not, get a new link.</p>
  <a class="button primary wide" href="/login">Sign in</a>
  <a class="button secondary wide" href="/password">Get a new link</a>
</div>`);

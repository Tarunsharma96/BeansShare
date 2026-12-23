import { html } from './html.js';
import { icon } from './icons.js';

export const MAX_PASSWORD = 20;

/**
 * Release notes, expiry and password. Used before a link is created and when changing it later.
 * New links start at 3 days; an existing build keeps the expiry it has.
 */
export const linkFields = (build) => {
  const { notes, expires_at: expiresAt, password_hash: hasPassword } = build ?? {};
  return html`
<label for="notes">Release notes (optional)</label>
<textarea id="notes" name="notes" rows="4" maxlength="5000" placeholder="What should testers know about this build?">${notes}</textarea>
<div class="pair">
  <div>
    <label for="expires">Link expires</label>
    <select id="expires" name="expires">
      ${expiresAt && html`<option value="keep">${expiresAt < Date.now() ? 'Expired' : 'On'} ${new Date(expiresAt).toISOString().slice(0, 10)}</option>`}
      <option value="">When the build is deleted</option>
      <option value="1">In 1 day</option>
      <option value="3"${!build && html` selected`}>In 3 days</option>
      <option value="7">In 7 days</option>
    </select>
  </div>
  <div>
    <label for="link-password">${hasPassword ? 'Change link password' : 'Link password (optional)'}</label>
    <div class="secret">
      <input id="link-password" name="password" type="password" autocomplete="new-password" maxlength="${MAX_PASSWORD}" placeholder="Up to ${MAX_PASSWORD} characters">
      <button type="button" data-reveal aria-label="Show password" title="Show password">${icon('eye')}${icon('eyeOff')}</button>
    </div>
    ${hasPassword && html`<label class="check"><input type="checkbox" name="remove_password" value="1"> Remove the password</label>`}
  </div>
</div>`;
};

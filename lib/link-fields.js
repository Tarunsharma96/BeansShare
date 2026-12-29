import { html } from './html.js';
import { icon } from './icons.js';

export const MAX_PASSWORD = 8;

const DAY = 24 * 60 * 60 * 1000;
const NEW_LINK_DAYS = 3;
const onDate = (time) => new Date(time).toISOString().slice(0, 10);

/**
 * How many days a link has left, changed with - and +. A build is deleted after `keepDays`, so no link lasts
 * longer, and `linkDays` is the longest a new link can. `expires_was` lets the server leave the exact expiry alone when the number isn't changed.
 */
function expiryField(build, keepDays, linkDays) {
  const deleted = build && build.created_at + keepDays * DAY;
  const left = (time) => Math.ceil((time - Date.now()) / DAY);
  const max = build ? Math.max(1, left(deleted)) : linkDays;
  const expired = Boolean(build?.expires_at) && build.expires_at < Date.now();
  const days = expired ? 0 : build ? Math.max(1, left(Math.min(build.expires_at ?? deleted, deleted))) : Math.min(NEW_LINK_DAYS, linkDays);
  return html`<label for="expires">Link expires in</label>
    <div class="stepper">
      <button type="button" data-step="-1" aria-label="One day less">${icon('minus')}</button>
      <div><input id="expires" name="expires" type="number" inputmode="numeric" min="${expired ? 0 : 1}" max="${max}" step="1" value="${days}" required aria-describedby="expires-hint"><span>${days === 1 ? 'Day' : 'Days'}</span></div>
      <button type="button" data-step="1" aria-label="One day more">${icon('plus')}</button>
    </div>
    <p class="hint" id="expires-hint">${expired ? `Expired on ${onDate(build.expires_at)}. Add days to turn the link back on.` : `Up to ${max} ${max === 1 ? 'day' : 'days'}${build || linkDays === keepDays ? ', then the build is deleted' : ''}`}</p>
    ${build && html`<input type="hidden" name="expires_was" value="${days}">`}`;
}

/**
 * Release notes, expiry and password. Used before a link is created and when changing it later,
 * when `can` leaves out what someone's role doesn't let them change.
 */
export const linkFields = (build, keepDays, linkDays = keepDays, can = () => true) => {
  const { notes, password_hash: hasPassword } = build ?? {};
  return html`
${can('notes') && html`<label for="notes">Release notes (optional)</label>
<textarea id="notes" name="notes" rows="4" maxlength="5000" placeholder="What should testers know about this build?">${notes}</textarea>`}
<div class="pair">
  ${can('expiry') && html`<div>
    ${expiryField(build, keepDays, linkDays)}
  </div>`}
  ${can('edit') && html`<div>
    <label for="link-password">${hasPassword ? 'Change link password' : 'Link password (optional)'}</label>
    <div class="secret">
      <input id="link-password" name="password" type="password" autocomplete="new-password" maxlength="${MAX_PASSWORD}" placeholder="Up to ${MAX_PASSWORD} characters">
      <button type="button" data-reveal aria-label="Show password" title="Show password">${icon('eye')}${icon('eyeOff')}</button>
    </div>
    ${hasPassword && html`<label class="check"><input type="checkbox" name="remove_password" value="1"> Remove the password</label>`}
  </div>`}
</div>`;
};

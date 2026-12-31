import { config } from './config.js';
import { MAX_TESTERS } from './emails.js';
import { html, size } from './html.js';
import { icon, platformMark } from './icons.js';
import { labelFields } from './labels.js';
import { ticketsField } from './tickets.js';
import { linkFields } from './link-fields.js';

/** What a visitor gets after uploading. */
const ready = ({ canEmail, hosted }) => html`
<div class="ready" data-state="done" hidden>
  <div class="ready-title" role="status">${icon('check')}<div><h3>Your app is ready</h3><p>Share the link or QR code with your testers.</p></div></div>
  ${(canEmail || !hosted) && html`<div class="tabs" role="tablist" aria-label="Ways to share">
    <button type="button" role="tab" id="tab-link" aria-controls="share-link" aria-selected="true">Share link</button>
    <button type="button" role="tab" id="tab-email" aria-controls="share-email" aria-selected="false" tabindex="-1">Email testers</button>
  </div>`}
  <div class="ready-grid" id="share-link"${(canEmail || !hosted) && html` role="tabpanel" aria-labelledby="tab-link"`}>
    <div>
      <div class="link-box"><input id="upload-link" readonly aria-label="Share link"><button type="button" data-copy="" title="Copy link">${icon('copy')}${icon('check')}<span class="sr">Copy link</span></button></div>
      <div class="expiry"><div><span>Expiry date</span><strong></strong></div><b class="days"></b></div>
    </div>
    <figure><img class="qr" alt="QR code for the share link"><figcaption>Scan to install</figcaption></figure>
  </div>
  ${canEmail
    ? html`<form id="share-email" role="tabpanel" aria-labelledby="tab-email" novalidate hidden>
    <label for="tester-emails">Emails</label>
    <div class="address-box"><ul aria-label="Added addresses"></ul><input id="tester-emails" type="text" inputmode="email" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="tester@example.com" aria-describedby="email-hint email-error"></div>
    <p class="hint" id="email-hint">Add a comma after each address, up to ${MAX_TESTERS}. Testers won’t see each other’s addresses.</p>
    <label for="tester-message">Message to testers (optional)</label>
    <textarea id="tester-message" rows="3" maxlength="500"></textarea>
    <p class="error" id="email-error" role="alert" hidden>${icon('alert')} <span></span></p>
    <div id="email-sent" role="status"><div class="sent" hidden>${icon('mailCheck')}<div><strong>Email sent successfully!</strong><p></p></div></div></div>
    <button class="primary wide send"><span class="idle">${icon('mail')} Send Link</span><span class="busy">${icon('send')} Sending…</span></button>
  </form>`
    : !hosted && html`<div id="share-email" role="tabpanel" aria-labelledby="tab-email" hidden><p class="note">${icon('alert')} Emails can’t be sent yet. Add SMTP_USER and SMTP_PASSWORD to the .env file and restart. Visitors to the live site don’t see this tab until it works.</p></div>`}
  <p class="password-note">Testers will need the password you set, so send it to them too.</p>
  <p class="keep">Save this link now. It isn’t listed anywhere, so you can’t look it up later.</p>
  <div class="row"><a class="button secondary" data-manage>Open install page</a><button class="text" type="button" data-action="reset">Upload another</button></div>
</div>`;

const adminReady = html`
<div data-state="done" hidden>
  <p class="success" role="status">${icon('success')} Your build is ready to share</p>
  <p class="emailed" hidden></p>
  <p class="password-note">Testers will need the password you set, so send it to them too.</p>
  <div class="result">
    <img class="qr" alt="QR code for the share link">
    <div>
      <label for="upload-link">Share link</label>
      <div class="row"><input id="upload-link" readonly><button class="primary" type="button" data-copy="">Copy link</button></div>
      <div class="row"><a class="button secondary" data-manage>Manage build</a><button class="text" type="button" data-action="reset">Upload another</button></div>
    </div>
  </div>
</div>`;

/**
 * The upload box. public/upload.js shows one [data-state] at a time:
 * idle, settings, uploading, done or failed.
 */
export const uploader = ({ admin, tickets = true, maxBytes, keepDays, linkDays, teams = [], canEmail, hosted }) => html`
<div class="uploader" data-max="${maxBytes}">
  <label class="drop" data-state="idle">
    <input type="file" accept=".apk,.ipa">
    ${icon('upload')}
    <strong>Drag and drop your .apk or .ipa here</strong>
    <span class="button primary">Browse files</span>
    <span class="formats"><span>${platformMark.android} Android .apk</span><span>${platformMark.ios} iOS .ipa</span><span>Up to ${size(maxBytes)}</span></span>
  </label>

  <div class="panel" data-state="settings uploading done failed" hidden>
    <div class="file">
      <span data-mark="apk">${platformMark.android}</span><span data-mark="ipa">${platformMark.ios}</span><span data-mark="other">${icon('box')}</span>
      <div><strong class="file-name"></strong><span class="file-size"></span></div>
      ${!admin && html`<div class="types"><span data-type="ipa">iOS .ipa</span><span data-type="apk">Android .apk</span></div>`}
    </div>

    <form data-state="settings" hidden>
      ${admin && labelFields()}
      ${admin && tickets && ticketsField()}
      ${linkFields(null, keepDays, linkDays)}
      ${teams.length > 0 && html`<fieldset class="choices"><legend>Share with Teams</legend>
        ${teams.map(({ id, name, addresses }) => html`<label class="check"><input type="checkbox" name="teams" value="${id}" checked> ${name} <span>${addresses.length}</span></label>`)}
        <p class="hint">${config.mail ? 'Members get an email with the link, and a notification if they have an account.' : 'Members get a notification if they have an account.'}</p>
      </fieldset>`}
      <div class="row"><button class="primary">${icon('link')} Get Link</button><button class="text" type="button" data-action="reset">Choose another file</button></div>
    </form>

    <div data-state="uploading" hidden>
      <progress max="100" value="0" aria-label="Upload progress"></progress>
      <div class="between"><span class="status" role="status"></span><button class="text" type="button" data-action="cancel">Cancel</button></div>
    </div>

    ${admin ? adminReady : ready({ canEmail, hosted })}

    <div data-state="failed" hidden>
      <p class="error" role="alert">${icon('alert')} <span class="message"></span></p>
      <div class="row"><button class="primary" type="button" data-action="retry">Try again</button><button class="secondary" type="button" data-action="reset">Choose another file</button></div>
    </div>
  </div>
  <noscript><p class="error">Uploading needs JavaScript. Turn it on and reload the page.</p></noscript>
</div>`;

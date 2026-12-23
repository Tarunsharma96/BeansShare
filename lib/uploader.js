import { html, size } from './html.js';
import { icon, platformMark } from './icons.js';
import { linkFields } from './link-fields.js';

/**
 * The upload box. public/upload.js shows one [data-state] at a time:
 * idle, settings, uploading, done or failed.
 */
export const uploader = ({ admin, maxBytes }) => html`
<div class="uploader" data-max="${maxBytes}" data-admin="${admin ? 'yes' : 'no'}">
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
    </div>

    <form data-state="settings" hidden>
      ${linkFields()}
      <div class="admin-field">
        <label for="admin-password">Admin password, needed to upload</label>
        <input id="admin-password" type="password" autocomplete="current-password" required>
      </div>
      <p class="error" id="form-error" role="alert" hidden></p>
      <div class="row"><button class="primary">${icon('link')} Get Link</button><button class="text" type="button" data-action="reset">Choose another file</button></div>
    </form>

    <div data-state="uploading" hidden>
      <progress max="100" value="0" aria-label="Upload progress"></progress>
      <div class="between"><span class="status" role="status"></span><button class="text" type="button" data-action="cancel">Cancel</button></div>
    </div>

    <div data-state="done" hidden>
      <p class="success" role="status">${icon('success')} Your build is ready to share</p>
      <p class="password-note">Testers will need the password you set, so send it to them too.</p>
      <div class="result">
        <img class="qr" alt="QR code for the share link">
        <div>
          <label for="upload-link">Share link</label>
          <div class="row"><input id="upload-link" readonly><button class="primary" type="button" data-copy="">Copy link</button></div>
          <div class="row"><a class="button secondary" data-manage>Manage build</a><button class="text" type="button" data-action="reset">Upload another</button></div>
        </div>
      </div>
    </div>

    <div data-state="failed" hidden>
      <p class="error" role="alert">${icon('alert')} <span class="message"></span></p>
      <div class="row"><button class="primary" type="button" data-action="retry">Try again</button><button class="secondary" type="button" data-action="reset">Choose another file</button></div>
    </div>
  </div>
  <noscript><p class="error">Uploading needs JavaScript. Turn it on and reload the page.</p></noscript>
</div>`;

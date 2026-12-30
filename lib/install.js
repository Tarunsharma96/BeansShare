import { ticketButtons } from './tickets.js';
import { html, plural, size, timestamp } from './html.js';
import { icon, platformMark } from './icons.js';
import { page } from './layout.js';
import { androidVersion, appIcon, minimumOs, signingNote, timeLeft, version } from './views.js';

const SIGNING = { 'ad-hoc': 'Ad Hoc', development: 'Development', enterprise: 'Enterprise', 'app-store': 'App Store', none: 'Not signed' };

/** Leaves out rows the file has no answer for. */
const table = (rows) => html`<dl class="table card">${rows
  .filter(([, value]) => value)
  .map(([name, value]) => html`<div><dt>${name}</dt><dd>${value}</dd></div>`)}</dl>`;

const overview = (b) => table([
  ['App name', b.name],
  ['Version', b.version],
  ['Build', b.build_number],
  ['File size', size(b.size)],
  ['Uploaded on', timestamp(b.created_at)],
]);

function details(b) {
  const d = b.details ?? {};
  const list = (values) => values?.join(', ');
  if (b.platform === 'ios') {
    return table([
      ['Bundle ID', b.bundle_id],
      ['Minimum iOS version', b.min_os && minimumOs(b)],
      ['Built with', d.sdk && `iOS ${d.sdk} SDK`],
      ['Supported devices', list(d.devices)],
      ['Signing', SIGNING[b.signing?.type]],
      ['Registered devices', b.signing?.devices > 0 && String(b.signing.devices)],
    ]);
  }
  return table([
    ['Package', b.bundle_id],
    ['Minimum Android version', b.min_os && minimumOs(b)],
    ['Target Android version', d.target_os && androidVersion(d.target_os)],
    ['Supported screens', list(d.screens)],
    ['Supported densities', list(d.densities)],
    ['Supported architectures', d.architectures && (list(d.architectures) || 'All')],
    ['Debuggable', d.architectures && (d.debuggable ? 'Yes' : 'No')],
  ]);
}

/** The main button. The page's script picks the phone version on a matching phone. */
function action(b, { installUrl, secure }) {
  const download = html`<a class="primary button" href="/b/${b.id}/download">${icon('download')} Download App</a>`;
  if (b.platform === 'android') return download;
  const install = secure && html`<a class="primary button on-phone" href="${installUrl}">${icon('download')} Install App</a>`;
  return html`${install}<div class="elsewhere">${download}</div>`;
}

function tip(b, { secure }) {
  if (b.platform === 'android') return html`<p class="tip on-phone">Open the file when it finishes. If Android asks, allow your browser to install apps.</p>`;
  if (secure) return html`<p class="tip on-phone">Tap Install when asked, then look for the app on your Home Screen.</p>`;
  return html`<p class="note on-phone">${icon('alert')} This link has to use HTTPS before an iPhone can install from it. Ask the person who sent it for an https:// link.</p>`;
}

const feedbackForm = (b, { sent, error, values = {} }) =>
  sent
    ? html`<div class="card thanks" role="status">${icon('success')}<strong>Thanks for your feedback</strong><p><a href="/b/${b.id}#feedback">Send more</a></p></div>`
    : html`
<form class="card" method="post" action="/b/${b.id}/feedback#feedback">
  <fieldset class="stars">
    <legend class="sr">Your rating</legend>
    ${[1, 2, 3, 4, 5].map((n) => html`<label title="${plural(n, 'star')}"><input type="radio" name="rating" value="${n}" required${Number(values.rating) === n && html` checked`}>${icon('star')}<span class="sr">${plural(n, 'star')}</span></label>`)}
  </fieldset>
  <label for="email">Email (optional)</label>
  <input id="email" name="email" type="email" autocomplete="email" maxlength="254" value="${values.email}">
  <label for="comment">Comments (optional)</label>
  <textarea id="comment" name="comment" rows="3" maxlength="2000">${values.comment}</textarea>
  ${error && html`<p class="error" role="alert">${icon('alert')} ${error}</p>`}
  <button class="primary wide">Submit</button>
  <p class="fine">Only the people who manage this build can see what you send.</p>
</form>`;

/** The page a share link opens. */
/** `can` leaves out what the role of someone who is signed in doesn't show. */
export const installPage = (b, { can = () => true, ...options }) => {
  const tickets = can('tickets') && ticketButtons(b, (title) => html`<h2>${title}</h2>`);
  return page(`${b.name} ${version(b)}`, html`
<article class="install" data-platform="${b.platform}">
  <header class="card">
    ${appIcon(b)}
    <div class="who-app"><h1>${b.name}</h1><p>${platformMark[b.platform]} .${b.platform === 'ios' ? 'ipa' : 'apk'}</p></div>
    <div class="get">${action(b, options)}<p class="expires">${icon('timer')} ${timeLeft(b, options.keepDays) ? `Expires in ${timeLeft(b, options.keepDays)}` : 'Link expired'}</p></div>
    ${tip(b, options)}
  </header>
  <div class="main">
    ${signingNote(b) && html`<p class="note">${icon('alert')} ${signingNote(b)}</p>`}
    ${tickets && html`<section>${tickets}</section>`}
    ${b.notes && can('details') && html`<section><h2>What’s New</h2><p class="card notes">${b.notes}</p></section>`}
    ${can('details') && html`<section><h2>App Overview</h2>${overview(b)}</section>
    <section><h2>App Details</h2>${details(b)}</section>`}
  </div>
  <div class="side">
    ${can('qr') && html`<section>
      <h2>Share</h2>
      <div class="card">
        <div class="scan-me"><img class="qr" src="/b/${b.id}/qr.svg" alt="QR code for this page"><p>Scan to open on your ${b.platform === 'ios' ? 'iPhone or iPad' : 'Android phone'}</p></div>
        <div class="url"><span>Link</span><code>/b/${b.id}</code><button class="secondary small" type="button" data-copy="${options.link}">Copy</button></div>
      </div>
    </section>`}
    <section id="feedback"><h2>Rate &amp; Feedback</h2>${feedbackForm(b, options)}</section>
  </div>
</article>`);
};

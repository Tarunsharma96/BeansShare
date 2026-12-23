import { date, html, plural, size } from './html.js';
import { icon, logo, platformMark } from './icons.js';
import { page } from './layout.js';
import { linkFields } from './link-fields.js';
import { uploader } from './uploader.js';

const PLATFORM = { android: 'Android', ios: 'iOS' };

const ANDROID = {
  21: '5.0', 22: '5.1', 23: '6.0', 24: '7.0', 25: '7.1', 26: '8.0', 27: '8.1', 28: '9', 29: '10',
  30: '11', 31: '12', 32: '12L', 33: '13', 34: '14', 35: '15', 36: '16',
};
export const androidVersion = (api) => (ANDROID[api] ? `Android ${ANDROID[api]}` : `API ${api}`);
export function minimumOs(b) {
  if (!b.min_os) return '–';
  if (b.platform === 'ios') return `iOS ${b.min_os}`;
  return androidVersion(b.min_os);
}

export const version = (b) => [b.version ?? '–', b.build_number && `(${b.build_number})`].filter(Boolean).join(' ');

export const appIcon = (b) =>
  b.has_icon
    ? html`<img class="icon" src="/b/${b.id}/icon" alt="">`
    : html`<span class="icon letter" aria-hidden="true">${[...b.name][0]?.toUpperCase()}</span>`;

export const loginPage = (error) =>
  page('Admin – BeansShare', html`
<form class="card box" method="post" action="/admin/login">
  ${logo}
  <h1>Admin login</h1>
  <p>Log in to see and manage every build.</p>
  <label for="password">Admin password</label>
  <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
  ${error && html`<p class="error" role="alert">${icon('alert')} ${error}</p>`}
  <button class="primary wide">Log in</button>
</form>`);

const isExpired = (b) => Boolean(b.expires_at) && b.expires_at < Date.now();
/** When the link stops working: on its own expiry date, or when the build is deleted. */
export const linkEnds = (b, keepDays) => {
  const deleted = b.created_at + keepDays * 24 * 60 * 60 * 1000;
  return Math.min(b.expires_at ?? deleted, deleted);
};
const expiry = (b, keepDays) => html`${isExpired(b) ? 'Expired' : 'Will expire'} on ${date(linkEnds(b, keepDays))}`;

const HOUR = 60 * 60 * 1000;
const SOON = 48 * HOUR;
/** How long the link keeps working, such as "2d 23h", or null once it has stopped. */
export function timeLeft(b, keepDays) {
  const hours = Math.floor((linkEnds(b, keepDays) - Date.now()) / HOUR);
  if (hours < 0) return null;
  if (hours < 1) return 'less than 1h';
  const days = Math.floor(hours / 24);
  return [days && `${days}d`, hours % 24 && `${hours % 24}h`].filter(Boolean).join(' ');
}

function status(b, keepDays) {
  if (!timeLeft(b, keepDays)) return html`<span class="tag bad">Expired</span>`;
  if (linkEnds(b, keepDays) - Date.now() < SOON) return html`<span class="tag soon">Expires soon</span>`;
  return html`<span class="tag good">Active</span>`;
}

const buildRow = (b, { base, keepDays }) => html`
<tr data-platform="${b.platform}">
  <td class="pick"><label><input type="checkbox" name="id" value="${b.id}" data-name="${b.name} ${version(b)}" autocomplete="off"><span class="sr">Select ${b.name} ${version(b)}</span></label></td>
  <td class="app-cell"><div>${appIcon(b)}<div class="who"><a class="name" href="/admin/${b.id}">${b.name}</a><span>${b.bundle_id}</span></div></div></td>
  <td><span class="tag">${platformMark[b.platform]} ${PLATFORM[b.platform]}</span></td>
  <td class="version">${version(b)}<span>${size(b.size)}</span></td>
  <td>${status(b, keepDays)}${b.password_hash && html` <span class="locked" title="Password needed">${icon('lock')}<span class="sr">Password needed</span></span>`}</td>
  ${timeLeft(b, keepDays) ? html`<td class="left">${timeLeft(b, keepDays)}</td>` : html`<td class="left none">–</td>`}
  <td class="count">${b.downloads}</td>
  <td class="copy"><button class="secondary small" type="button" data-copy="${base}/b/${b.id}">Copy link</button><button class="danger small remove" name="only" value="${b.id}" title="Delete" aria-label="Delete ${b.name} ${version(b)}" data-confirm="Delete ${b.name} ${version(b)}? The file and its link are removed for good.">${icon('trash')}</button></td>
</tr>`;

/** How much of the storage limit is used. There is no limit when builds are kept on this computer. */
function storage(builds, { pending, maxStorage: max, bucket }) {
  const used = builds.reduce((sum, b) => sum + b.size, pending);
  const left = Math.max(0, max - used);
  const percent = Math.min(100, (used / max) * 100);
  const level = percent >= 90 ? 'red' : percent >= 75 ? 'orange' : percent >= 50 ? 'yellow' : 'green';
  const limited = Number.isFinite(max);
  return html`
<section class="storage card ${level}" aria-labelledby="storage">
  <div class="between"><div><h2 id="storage">Storage</h2><span class="tag">${bucket ? `Bucket: ${bucket}` : 'On this computer'}</span></div>${limited && html`<strong>${left ? `${size(left)} left` : 'Full'}</strong>`}</div>
  ${limited && html`<progress max="100" value="${percent.toFixed(1)}" aria-labelledby="storage"></progress>`}
  <div class="between"><span>${size(used)} used${limited && ` (${percent > 0 && percent < 1 ? 'less than 1' : Math.floor(percent)}%)`}</span><span>Storage limit: <b>${limited ? size(max) : 'none'}</b></span></div>
  ${pending > 0 && html`<p>Includes ${size(pending)} for unfinished uploads.</p>`}
  ${percent >= 90 && html`<p>Delete builds you no longer need to make room.</p>`}
</section>`;
}

const chips = (builds) => html`
<div class="chips" role="group" aria-label="Filter by platform">
  <button type="button" data-filter="" aria-pressed="true">All <span>${builds.length}</span></button>
  ${Object.entries(PLATFORM).map(([key, name]) => html`<button type="button" data-filter="${key}" aria-pressed="false">${platformMark[key]} ${name} <span>${builds.filter((b) => b.platform === key).length}</span></button>`)}
</div>`;

const stat = (name, value, note) => html`<div class="card"><dt>${name}</dt><dd>${value.toLocaleString('en')}<span>${note}</span></dd></div>`;

function stats(builds, keepDays) {
  const sum = (key) => builds.reduce((total, b) => total + (b[key] ?? 0), 0);
  const active = builds.filter((b) => timeLeft(b, keepDays));
  const soon = active.filter((b) => linkEnds(b, keepDays) - Date.now() < SOON).length;
  return html`
<dl class="stats">
  ${stat('Total builds', builds.length, `${size(sum('size'))} stored`)}
  ${stat('Active builds', active.length, soon ? `${soon} expiring soon` : 'None expiring soon')}
  ${stat('Downloads', sum('downloads'), `From ${plural(builds.filter((b) => b.downloads).length, 'build')}`)}
  ${stat('Page views', sum('views'), 'Not counting yours')}
</dl>`;
}

export const dashboardPage = (builds, { maxBytes, keepDays, base, deleted, teams, ...space }) =>
  page('Builds – BeansShare', html`
<div class="wrap">
  <div class="heading">
    <h1>Your Builds</h1>
    ${builds.length > 0 && html`<div class="search"><label class="sr" for="search">Search builds</label>${icon('search')}<input id="search" type="search" placeholder="Search builds"></div>
    <button class="primary" type="button" id="upload-toggle" aria-expanded="false" aria-controls="upload">${icon('plus')} Upload build</button>`}
  </div>
  <section id="upload"${builds.length > 0 && html` hidden`}>${uploader({ admin: true, maxBytes, teams })}</section>
  ${deleted > 0 && html`<p class="success" id="deleted" role="status">${icon('success')} ${plural(deleted, 'build')} deleted</p>`}
  <div id="build-list">
    ${builds.length
      ? html`${stats(builds, keepDays)}
    ${storage(builds, space)}
    ${chips(builds)}
    <form class="card" id="builds-form" method="post" action="/admin/delete">
    <div class="bulk">
      <label class="check"><input type="checkbox" id="pick-all" autocomplete="off"> Select all</label>
      <span id="picked" role="status"></span>
      <button class="danger small" id="delete-picked" disabled>${icon('trash')} Delete<span> selected</span></button>
    </div>
    <table class="builds">
      <thead><tr><th><span class="sr">Select</span></th><th>App</th><th>Platform</th><th>Version</th><th>Status</th><th>Expires in</th><th>Downloads</th><th><span class="sr">Actions</span></th></tr></thead>
      <tbody>${builds.map((b) => buildRow(b, { base, keepDays }))}</tbody>
    </table>
    </form>
    <p id="no-match" hidden>No builds match. Try another search or filter.</p>`
      : html`<div class="empty card">${icon('box')}<h3>No builds yet</h3><p>Upload your first APK or IPA to get its link and QR code.</p></div>`}
  </div>
</div>`, { kind: 'app' });

export function signingNote(b) {
  if (b.platform !== 'ios' || !b.signing) return null;
  const { type, devices, expires } = b.signing;
  if (expires && expires < Date.now()) return html`Its provisioning profile expired on ${date(expires)}, so it won’t install.`;
  if (type === 'none') return 'This build has no provisioning profile, so iPhones won’t install it. Export it as Ad Hoc, Development or Enterprise.';
  if (type === 'app-store') return 'This build is signed for the App Store, so it can’t be installed from a link. Export it as Ad Hoc, Development or Enterprise.';
  if (type === 'enterprise') return 'Enterprise build. It installs on any iPhone that trusts your organization.';
  if (devices) return `Installs only on the ${devices} ${devices === 1 ? 'device' : 'devices'} registered in its provisioning profile.`;
  return null;
}

const facts = (b) => html`
<dl class="facts">
  <div><dt>Version</dt><dd>${b.version ?? '–'}</dd></div>
  <div><dt>Build</dt><dd>${b.build_number ?? '–'}</dd></div>
  <div><dt>Size</dt><dd>${size(b.size)}</dd></div>
  <div><dt>Requires</dt><dd>${minimumOs(b)}</dd></div>
  <div><dt>Uploaded</dt><dd>${date(b.created_at)}</dd></div>
</dl>`;

const feedbackList = (feedback) => html`
<section class="feedback card">
  <h2>Feedback</h2>
  ${feedback.length
    ? html`<p>${(feedback.reduce((sum, f) => sum + f.rating, 0) / feedback.length).toFixed(1)} out of 5 from ${plural(feedback.length, 'rating')}</p>
  <ul>${feedback.map((f) => html`<li><span class="rating" role="img" aria-label="${f.rating} out of 5 stars">${[1, 2, 3, 4, 5].map((n) => html`<span${n <= f.rating && html` class="on"`}>${icon('star')}</span>`)}</span>
    ${f.comment && html`<p>${f.comment}</p>`}<p class="from">${f.email && html`<a href="mailto:${f.email}">${f.email}</a>, `}${date(f.created_at)}</p></li>`)}</ul>`
    : html`<p>Ratings and comments from testers will appear here.</p>`}
</section>`;

export const managePage = (b, { link, keepDays, saved, needsHttps, feedback }) =>
  page(`${b.name} ${version(b)}`, html`
<div class="wrap">
<p class="back"><a href="/admin">All builds</a></p>
<div class="title">${appIcon(b)}<div><h1>${b.name}</h1><p>${PLATFORM[b.platform]} ${version(b)}, ${plural(b.downloads, 'download')}. ${expiry(b, keepDays)}.</p></div></div>
<section class="share card">
  <img class="qr" src="/b/${b.id}/qr.svg" alt="QR code for the share link">
  <div>
    <h2>Share this link</h2>
    <div class="row"><label class="sr" for="link">Share link</label><input id="link" readonly value="${link}"><button class="primary" type="button" data-copy="${link}">Copy link</button></div>
    <p><a href="/b/${b.id}">Open the install page</a></p>
    ${needsHttps && html`<p class="note">${icon('alert')} iPhones install only over HTTPS. Set PUBLIC_URL to an https:// address before sharing this build.</p>`}
    ${signingNote(b) && html`<p class="note">${icon('alert')} ${signingNote(b)}</p>`}
  </div>
</section>
${facts(b)}
${feedbackList(feedback)}
<form class="settings card" method="post" action="/admin/${b.id}">
  <h2>Link settings</h2>
  ${linkFields(b)}
  <button class="primary">Save settings</button>
  ${saved && html`<span class="success" role="status">${icon('success')} Settings saved</span>`}
</form>
<form class="delete" method="post" action="/admin/${b.id}/delete" data-confirm="Delete ${b.name} ${version(b)}? The file and its link are removed for good.">
  <button class="danger">${icon('trash')} Delete build</button>
</form>
</div>`, { kind: 'app' });

export const unlockPage = (b, error) =>
  page('Password needed', html`
<form class="card box" method="post" action="/b/${b.id}/unlock">
  ${icon('shield')}
  <h1>This build is locked</h1>
  <p>Enter the password you were given with the link.</p>
  <label for="password">Password</label>
  <input id="password" name="password" type="password" autocomplete="off" required autofocus>
  ${error && html`<p class="error" role="alert">${icon('alert')} ${error}</p>`}
  <button class="primary wide">Open</button>
</form>`);

export const messagePage = (title, text) => page(title, html`<div class="card box"><h1>${title}</h1><p>${text}</p></div>`);

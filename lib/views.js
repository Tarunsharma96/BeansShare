import { isRepeat } from './builds.js';
import { date, html, plural, size, timestamp } from './html.js';
import { eachDay, perDay, ringMark, stat } from './stat.js';
import { icon, logo, platformMark } from './icons.js';
import { labelFields, labelFilter, labels } from './labels.js';
import { page } from './layout.js';
import { linkFields } from './link-fields.js';
import { uploader } from './uploader.js';

export const PLATFORM = { android: 'Android', ios: 'iOS' };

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

/** The time left on the link, with a bar that shrinks from the upload until the link ends. */
function ends(b, keepDays) {
  const end = linkEnds(b, keepDays);
  const left = timeLeft(b, keepDays);
  const [level, note] = !left ? ['over', 'Link is off'] : end - Date.now() < SOON ? ['ending', 'Expires soon'] : ['live', 'Active'];
  const percent = left ? Math.min(100, ((end - Date.now()) / (end - b.created_at)) * 100) : 0;
  return html`<td class="ends ${level}"><div><strong class="left">${left ?? 'Expired'}</strong>${b.password_hash && html`<span class="locked" title="Password needed">${icon('lock')}<span class="sr">Password needed</span></span>`}</div><progress max="100" value="${percent.toFixed(1)}" aria-hidden="true"></progress><span>${note}</span></td>`;
}

/** Leads to an app's other builds, if it has any. */
const historyLink = (app) => app?.count > 1 && html`<a class="kind history" href="/admin/apps/${app.id}">${icon('history')} ${app.count} versions</a>`;

/** On an app's own page, says which build its link opens and which ones it never will. */
const place = (b, latest) =>
  b.id === latest?.id ? html` <b class="place">Latest</b>` : b.visitor && html` <b class="place visitor" title="Uploaded by a visitor, so the latest link never opens it">Visitor</b>`;

const qrNote = (b, keepDays) => {
  if (!timeLeft(b, keepDays)) return 'This link has expired, so testers can’t open it.';
  return b.password_hash ? 'Testers will also need the link’s password.' : 'Scan it with a phone to open the install page.';
};

// `history` finds the app a build belongs to. An app's own page gives `app` instead.
function buildRow(b, { base, keepDays, history, app, repeat }) {
  const upload = repeat && `Upload ${b.upload_number}`;
  const title = [`${b.name} ${version(b)}`, upload].filter(Boolean).join(', ');
  return html`
<tr data-platform="${b.platform}" data-type="${b.type}" data-client="${b.client?.toLowerCase()}" data-created="${b.created_at}" data-ends="${linkEnds(b, keepDays)}" data-downloads="${b.downloads}">
  <td class="pick"><label><input type="checkbox" name="id" value="${b.id}" data-name="${title}" autocomplete="off"><span class="sr">Select ${title}</span></label></td>
  <td class="app-cell"><div><div class="app-mark">${appIcon(b)}<span title="${PLATFORM[b.platform]}">${platformMark[b.platform]}<span class="sr">${PLATFORM[b.platform]}</span></span></div><div class="who"><a class="name" href="/admin/${b.id}">${b.name}</a><span class="bundle">${b.bundle_id}</span>${labels(b, historyLink(history?.(b)))}</div></div></td>
  <td class="version">${version(b)}${upload && html` <b class="place upload" title="This version was uploaded more than once">${upload}</b>`}${app && place(b, app.latest)}<span>${size(b.size)}</span></td>
  ${ends(b, keepDays)}
  <td class="count">${b.downloads}</td>
  <td class="copy"><button class="soft small" type="button" data-copy="${base}/b/${b.id}">${icon('link')}${icon('check')}<span>Copy link</span></button><button class="soft small show-qr" type="button" title="QR code" aria-label="Show the QR code for ${title}" data-qr="/b/${b.id}/qr.svg" data-link="${base}/b/${b.id}" data-title="${title}" data-note="${qrNote(b, keepDays)}">${icon('qr')}</button><button class="danger small remove" name="only" value="${b.id}" title="Delete" aria-label="Delete ${title}" data-confirm="Delete ${title}? The file and its link are removed for good.">${icon('trash')}</button></td>
</tr>`;
}

/** How much of the storage limit is used. There is no limit when builds are kept on this computer. */
function storage(builds, { pending, maxStorage: max, bucket }) {
  const used = builds.reduce((sum, b) => sum + b.size, pending);
  const left = Math.max(0, max - used);
  const percent = Math.min(100, (used / max) * 100);
  const level = percent >= 90 ? 'red' : percent >= 75 ? 'orange' : percent >= 50 ? 'yellow' : 'teal';
  const limited = Number.isFinite(max);
  const [amount, unit] = size(used).split(' ');
  return html`<div class="card stat storage ${level}"${pending > 0 && html` title="Includes ${size(pending)} for unfinished uploads"`}>
    <dt>${bucket ? `Storage in ${bucket}` : 'Storage used'}</dt>
    <dd class="value">${amount} <small>${unit}</small></dd>
    <dd class="about">${limited ? `${left ? `${size(left)} left` : 'Full'} of ${size(max)}` : 'On this computer'}</dd>
    <dd class="gauge">${limited ? html`${ringMark(percent / 100)}<span>${percent > 0 && percent < 1 ? '<1' : Math.floor(percent)}%<span class="sr"> used</span></span>` : icon('hardDrive')}</dd>
  </div>`;
}

const chip = (key, name, mark, count, none) =>
  html`<button type="button" data-filter="${key}" aria-pressed="false"${!count && html` disabled title="${none}"`}>${mark} ${name}${count > 0 && html` <span>${count}</span>`}</button>`;
const chips = (builds, keepDays) => html`
<div class="chips" role="group" aria-label="Filter builds">
  <button type="button" data-filter="" aria-pressed="true">All <span>${builds.length}</span></button>
  ${Object.entries(PLATFORM).map(([key, name]) => chip(key, name, platformMark[key], builds.filter((b) => b.platform === key).length, `No ${name} builds yet`))}
  ${chip('expired', 'Expired', icon('timer'), builds.filter((b) => !timeLeft(b, keepDays)).length, 'No expired links')}
</div>`;

/** Offers to delete the builds nobody can open any more. */
function cleanUpNote(builds, keepDays) {
  const expired = builds.filter((b) => !timeLeft(b, keepDays));
  if (!expired.length) return null;
  const one = expired.length === 1;
  const space = size(expired.reduce((sum, b) => sum + b.size, 0));
  return html`
<form class="cleanup" method="post" action="/admin/delete" data-confirm="Delete ${plural(expired.length, 'expired build')}? This can’t be undone.">
  <span class="badge">${icon('timer')}</span>
  <div><h2>${plural(expired.length, 'expired build')} ${one ? 'is' : 'are'} using ${space}</h2><p>Testers can’t open ${one ? 'it' : 'them'}. Delete what you don’t need to free up space.</p></div>
  <input type="hidden" name="expired" value="1">${expired.map((b) => html`<input type="hidden" name="id" value="${b.id}">`)}
  <button class="secondary small" type="button" data-review>Review</button>
  <button class="danger small">${icon('trash')} ${one ? 'Delete' : `Delete all ${expired.length}`}</button>
</form>`;
}

const viewsPerDay = (builds) => eachDay((day) => builds.reduce((total, b) => total + (b.views_on?.[day] ?? 0), 0));

function stats(builds, keepDays, visits, space) {
  const sum = (key) => builds.reduce((total, b) => total + (b[key] ?? 0), 0);
  const active = builds.filter((b) => timeLeft(b, keepDays));
  const expired = builds.filter((b) => !timeLeft(b, keepDays));
  const soon = active.filter((b) => linkEnds(b, keepDays) - Date.now() < SOON).length;
  return html`
<dl class="stats six">
  ${stat('blue', 'Total builds', builds.length, `${size(sum('size'))} stored`, { days: eachDay((day, end) => builds.filter((b) => b.created_at <= end).length) })}
  ${stat('green', 'Active builds', active.length, soon ? `${soon} expiring soon` : 'None expiring soon', {
    share: active.length / builds.length,
    days: eachDay((day, end) => builds.filter((b) => b.created_at <= end && linkEnds(b, keepDays) > end).length),
  })}
  ${stat('red', 'Expired builds', expired.length, expired.length ? `${size(expired.reduce((total, b) => total + b.size, 0))} used` : 'None right now', {
    days: eachDay((day, end) => builds.filter((b) => linkEnds(b, keepDays) <= end).length),
  })}
  ${stat('orange', 'Downloads', sum('downloads'), `From ${plural(builds.filter((b) => b.downloads).length, 'build')}`, { days: perDay(visits.map((v) => v.at)) })}
  ${stat('purple', 'Page views', sum('views'), 'Excluding yours', { days: viewsPerDay(builds) })}
  ${storage(builds, space)}
</dl>`;
}

/** The builds, with buttons to delete them. */
const buildTable = (builds, options) => html`
    <form class="card" id="builds-form" method="post" action="/admin/delete">
    ${options.app && html`<input type="hidden" name="app" value="${options.app.id}">`}
    <div class="bulk">
      <label class="check"><input type="checkbox" id="pick-all" autocomplete="off"> <span>Select all</span></label>
      <span id="picked" role="status"></span>
      <button class="danger small" id="delete-picked" disabled>${icon('trash')} Delete<span> selected</span></button>
    </div>
    <table class="builds">
      <thead><tr><th><span class="sr">Select</span></th><th>App</th><th>Version</th><th>Expires in</th><th>Downloads</th><th><span class="sr">Actions</span></th></tr></thead>
      <tbody>${builds.map((b) => buildRow(b, { ...options, repeat: isRepeat(b, builds) }))}</tbody>
    </table>
    </form>
    <dialog id="qr" aria-labelledby="qr-title">
      <h2 id="qr-title"></h2>
      <img class="qr" alt="QR code for the share link">
      <p></p>
      <div class="row"><button class="primary" type="button" data-copy="">Copy link</button><button class="secondary" type="button" data-close>Close</button></div>
    </dialog>`;

const deletedNote = (count) => count > 0 && html`<p class="success" id="deleted" role="status">${icon('success')} ${plural(count, 'build')} deleted</p>`;

const httpsNote = html`<p class="note">${icon('alert')} iPhones install only over HTTPS. Set PUBLIC_URL to an https:// address before sharing this build.</p>`;

/** Every build of one app, and the link that always opens the newest. */
export const appPage = (app, { base, keepDays, deleted, needsHttps }) => {
  const { id, name, platform, builds, latest } = app;
  const link = `${base}/a/${id}`;
  return page(`${name} versions`, html`
<div class="wrap">
<p class="back"><a href="/admin">All builds</a></p>
<div class="title">${appIcon(latest ?? builds.find((b) => !b.visitor) ?? { name })}<div><h1>${name}</h1><p>${PLATFORM[platform]}, ${app.bundle_id}</p></div></div>
<section class="share card">
  <img class="qr" src="/a/${id}/qr.svg" alt="QR code for the latest version">
  <div>
    <h2>Always the latest version</h2>
    <p>This link and QR code never change. ${latest ? html`Right now they open <strong>${version(latest)}</strong>.` : 'They’ll work again when you upload a new version.'}</p>
    <div class="row"><label class="sr" for="link">Latest version link</label><input id="link" readonly value="${link}"><button class="primary" type="button" data-copy="${link}">Copy link</button></div>
    ${!latest && html`<p class="note">${icon('alert')} No version is available. Upload a new one, or change when an existing one expires.</p>`}
    ${needsHttps && httpsNote}
  </div>
</section>
<h2 class="versions">Version history</h2>
${deletedNote(deleted)}
${builds.length ? buildTable(builds, { base, keepDays, app }) : html`<div class="empty card">${icon('box')}<h3>No versions right now</h3><p>Builds are deleted ${keepDays} days after upload. The next one you upload will appear here.</p></div>`}
</div>`, { kind: 'app' });
};

export const dashboardPage = (builds, { maxBytes, keepDays, base, deleted, teams, history, visits, ...space }) =>
  page('Builds – BeansShare', html`
<div class="wrap">
  <div class="heading">
    <h1>Your Builds</h1>
    ${builds.length > 0 && html`<div class="search"><label class="sr" for="search">Search builds</label>${icon('search')}<input id="search" type="search" placeholder="Search builds"></div>
    <button class="primary" type="button" id="upload-toggle" aria-expanded="false" aria-controls="upload">${icon('plus')} Upload build</button>`}
  </div>
  <section id="upload"${builds.length > 0 && html` hidden`}>${uploader({ admin: true, maxBytes, teams })}</section>
  ${deletedNote(deleted)}
  <div id="build-list">
    ${builds.length
      ? html`${stats(builds, keepDays, visits, space)}
    ${cleanUpNote(builds, keepDays)}
    <div class="tools">${chips(builds, keepDays)}
      <div class="menus">${labelFilter(builds)}<label class="sr" for="sort">Sort by</label><select id="sort" autocomplete="off">
        <option value="newest">Newest first</option><option value="ending">Expiring soonest</option><option value="downloads">Most downloads</option>
      </select></div>
    </div>${buildTable(builds, { base, keepDays, history })}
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

const countries = new Intl.DisplayNames('en', { type: 'region' });
export const placeName = ({ country, city }) => (country ? [city, countries.of(country)].filter(Boolean).join(', ') : null);

/** Places with their number of downloads, most first. */
function placesOf(visits) {
  const places = new Map();
  for (const visit of visits) {
    const name = placeName(visit);
    if (!name) continue;
    if (!places.has(name)) places.set(name, { ...visit, name, count: 0 });
    places.get(name).count++;
  }
  return [...places.values()].sort((a, b) => b.count - a.count);
}

const MAX_DEVICES = 50; // shown on the page

/** Who downloaded a build: how many, on which devices and where. */
function activity(b, visits, { hosted }) {
  const places = placesOf(visits);
  const on = (platform) => visits.filter((v) => v.platform === platform).length;
  const missing = b.downloads - visits.length;
  const shown = visits.slice(0, MAX_DEVICES);
  return html`
<dl class="stats">
  ${stat('orange', 'Downloads', b.downloads, visits[0] ? html`Latest ${date(visits[0].at)}` : 'None yet', { days: perDay(visits.map((v) => v.at)) })}
  ${stat('purple', 'Page views', b.views ?? 0, 'Excluding yours', { days: viewsPerDay([b]) })}
  ${stat('green', 'On phones', on('ios') + on('android'), `${on('ios')} iOS, ${on('android')} Android`, { days: perDay(visits.filter((v) => v.platform !== 'other').map((v) => v.at)) })}
  ${stat('blue', 'Countries', new Set(visits.map((v) => v.country).filter(Boolean)).size, `${places.length} ${places.length === 1 ? 'place' : 'places'}`)}
</dl>
<section class="devices card" aria-labelledby="devices">
  <h2 id="devices">Devices</h2>
  ${shown.length
    ? html`<ul>${shown.map((v) => html`<li><span class="mark">${platformMark[v.platform] ?? icon('monitor')}</span><div><strong>${v.model}</strong><span>${v.os ?? 'Not a phone'}</span></div><div class="when"><span>${placeName(v) ?? 'Unknown place'}</span><span>${timestamp(v.at)}</span></div></li>`)}</ul>`
    : html`<p>Each device that downloads this build will be listed here, with its model and version.</p>`}
  ${visits.length > shown.length && html`<p>Showing the latest ${shown.length} of ${visits.length}.</p>`}
  ${missing > 0 && html`<p>${plural(missing, 'download')} without device details.</p>`}
</section>
<section class="locations card" aria-labelledby="locations">
  <div class="globe"><canvas role="img" aria-label="Globe marking where this build was downloaded. The same places are listed next to it."></canvas></div>
  <div>
    <h2 id="locations">Locations</h2>
    ${places.length
      ? html`<p>Approximate, from each device’s internet connection. Choose a place to see it on the globe.</p>
    <ul class="places">${places.slice(0, 100).map((p) => html`<li>${p.lat === null || p.lon === null ? html`<span>${icon('pin')} ${p.name}</span>` : html`<button type="button" aria-pressed="false" data-lat="${p.lat}" data-lon="${p.lon}" data-count="${p.count}">${icon('pin')} ${p.name}</button>`}<b>${p.count}<span class="sr"> ${p.count === 1 ? 'download' : 'downloads'}</span></b></li>`)}</ul>`
      : html`<p>${hosted ? 'Places will appear here once someone downloads this build.' : 'Places are recorded only on the live site, not when it runs on this computer.'}</p>`}
  </div>
</section>
<script src="/globe.js" defer></script>`;
}

export const managePage = (b, { link, keepDays, saved, needsHttps, feedback, visits, hosted, app }) =>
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
    ${app && html`<p>This link always opens ${version(b)}. For one that opens the newest version, see <a href="/admin/apps/${app.id}">version history</a>.</p>`}
    ${needsHttps && httpsNote}
    ${signingNote(b) && html`<p class="note">${icon('alert')} ${signingNote(b)}</p>`}
  </div>
</section>
${facts(b)}
${activity(b, visits, { hosted })}
${feedbackList(feedback)}
<form class="settings card" method="post" action="/admin/${b.id}">
  <h2>Link settings</h2>
  ${labelFields(b)}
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

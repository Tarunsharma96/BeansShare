import { html, size } from './html.js';
import { icon, platformMark } from './icons.js';
import { heading, page } from './layout.js';
import { uploader } from './uploader.js';
import { appIcon, PLATFORM, version } from './views.js';

// What signed-in people get instead of the public homepage: the upload box, or a guide for those who only test.
// Neither mentions what the person's role can't do.

const inWords = new Intl.ListFormat('en-GB');

const steps = (list) => html`<ol class="steps">${list.filter(Boolean).map(([title, text], i) => html`<li class="card"><span aria-hidden="true">${i + 1}</span><h3>${title}</h3><p>${text}</p></li>`)}</ol>`;

export const uploadPage = ({ who, teams, maxBytes, keepDays, canEmail }) => {
  const extras = ['what’s new', 'a build type', who.can('tickets') && 'Basecamp tickets', 'a password'].filter(Boolean);
  const facts = [
    [platformMark.android, 'Android', 'Upload an .apk. An .aab file can’t be installed directly.'],
    [platformMark.ios, 'iPhone', 'Ad Hoc and Development builds install only on devices registered in their provisioning profile. App Store builds can’t be installed from a link.'],
    [icon('timer'), 'Expiry', `A link lasts 3 days unless you choose another time. Builds are deleted after ${keepDays} days.`],
    [icon('history'), 'New version', `Upload it the same way.${who.can('versions') ? ' It’s added to the app’s version history.' : ' It gets a link of its own.'}`],
  ];
  return page('Upload Build – BeansShare', html`
<div class="wrap guide">
  ${heading('upload', 'Upload Build', 'Upload an APK or IPA and share it with your testers.')}
  ${uploader({ admin: true, tickets: who.can('tickets'), maxBytes, keepDays, teams })}
  <h2>How to upload a build</h2>
  ${steps([
    ['Choose the file', `An .apk or .ipa of up to ${size(maxBytes)}. The name, icon and version are read from it.`],
    ['Add details', `Add ${inWords.format(extras)} if you like.`],
    teams.length > 0 && ['Share with teams', `${canEmail ? 'Members get an email, and' : 'Members get'} a notification if they have an account.`],
    ['Get the link', 'Tap Get Link, then copy the link or share the QR code.'],
  ])}
  <h2>Good to know</h2>
  <ul class="facts-grid">${facts.map(([mark, title, text]) => html`<li class="card"><h3>${mark} ${title}</h3><p>${text}</p></li>`)}</ul>
</div>`, { kind: 'app', current: '/admin/upload', who });
};

const newestBuild = (newest) => newest
  ? html`<section class="card newest" aria-label="Newest build">${appIcon(newest)}<div><span>Newest build for you</span><strong>${newest.name}</strong><span>${PLATFORM[newest.platform]} ${version(newest)}</span></div><a class="button primary" href="/admin/${newest.id}">Open build</a></section>`
  : html`<section class="card newest" aria-label="Newest build"><span class="tile">${icon('box')}</span><div><strong>No builds for you yet</strong><span>When someone shares one with your team, it appears here and in your notifications.</span></div></section>`;

const openStep = (who, canEmail) => ['Open the build', `Find it under the bell, in ${who.can('all') ? 'Builds' : 'My builds'}${canEmail ? ' or in your email' : ''}.`];
const installStep = (who) => ['Install it', who.can('qr') ? 'Open its link on your phone, or scan the QR code.' : 'Open its install page on your phone.'];

const installing = html`
  <h2>Install on your phone</h2>
  <ul class="facts-grid">
    <li class="card"><h3>${platformMark.android} Android</h3><ol><li>On the install page, tap Download App.</li><li>Open the file when it finishes.</li><li>If Android asks, allow your browser to install apps.</li></ol></li>
    <li class="card"><h3>${platformMark.ios} iPhone</h3><ol><li>Open the install page in Safari.</li><li>Tap Install App, then Install when asked.</li><li>Look for the app on your Home Screen.</li></ol></li>
  </ul>
  <h2>If something goes wrong</h2>
  <dl class="card trouble">
    <div><dt>The iPhone won’t install it</dt><dd>Your iPhone may not be registered for this build. Ask the developer to add it.</dd></div>
    <div><dt>The iPhone says “Untrusted Developer”</dt><dd>Open Settings, General, VPN &amp; Device Management, and trust your company there.</dd></div>
    <div><dt>Android says “App not installed”</dt><dd>Another copy of the app may be in the way. Removing it can help, but that also deletes its data on your phone.</dd></div>
    <div><dt>The link has expired</dt><dd>Ask the person who shared it for a new one.</dd></div>
    <div><dt>It asks for a password</dt><dd>Use the one you were sent with the link, or ask the person who shared it.</dd></div>
  </dl>`;

/** For Testers. `newest` is the newest build they can open, if there is one. */
export const testPage = ({ who, newest, canEmail }) => {
  const checks = [who.can('details') && 'What’s New', who.can('tickets') && 'the linked tickets'].filter(Boolean);
  return page('How to Test – BeansShare', html`
<div class="wrap guide">
  ${heading('phone', 'How to Test', 'Install a build, try it, and tell the team what you found.')}
  ${newestBuild(newest)}
  <h2>Four steps</h2>
  ${steps([
    openStep(who, canEmail),
    installStep(who),
    ['Test it', checks.length ? `Check ${inWords.format(checks)} to see what to try.` : 'Try what you were asked to, and anything around it.'],
    ['Send feedback', 'On the install page, give it a rating and write what you found.'],
  ])}
  ${installing}
</div>`, { kind: 'app', current: '/admin/how-to-test', who });
};

/** The same for Members, who don't test. */
export const installGuide = ({ who, newest, canEmail }) =>
  page('How to Install – BeansShare', html`
<div class="wrap guide">
  ${heading('phone', 'How to Install', 'Get the newest version of our apps on your phone.')}
  ${newestBuild(newest)}
  <h2>Three steps</h2>
  ${steps([
    openStep(who, canEmail),
    installStep(who),
    ['Share your thoughts', 'On the install page, leave a rating or a comment if you like.'],
  ])}
  ${installing}
</div>`, { kind: 'app', current: '/admin/how-to-install', who });

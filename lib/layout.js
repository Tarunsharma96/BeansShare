import { html } from './html.js';
import { config } from './config.js';
import { icon, initials, logo } from './icons.js';
import { ROLES, getsNotices, hasBell, opensTeams } from './roles.js';

const brand = html`<a class="brand" href="/">${logo} BeansShare</a>`;

/** public/theme.js makes it work. */
const themeButton = html`<button class="theme" type="button" title="Switch between light and dark">${icon('sun')}${icon('moon')}<span class="words">Switch theme</span></button>`;

const SITE_LINKS = [
  ['/#features', 'Features'],
  ['/#how-it-works', 'How It Works'],
  ['/#pricing', 'Pricing'],
  ['/#faq', 'FAQ'],
];

const siteHeader = (who) => html`
<header class="top">
  <div class="wrap">
    ${brand}
    ${themeButton}
    <button class="menu-button" type="button" aria-expanded="false" aria-controls="site-nav" aria-label="Menu">${icon('menu')}</button>
    <nav id="site-nav" aria-label="Main">
      ${!who?.role && SITE_LINKS.map(([href, text]) => html`<a href="${href}">${text}</a>`)}
      ${who?.role
        ? html`<a class="button primary small" href="/admin">Dashboard</a>`
        : html`<a href="/login">Sign in</a><a class="button primary small" href="/#upload">Get Started</a>`}
    </nav>
  </div>
</header>`;

const navLink = (current, href, mark, text) => html`<a${current === href && html` class="current"`} href="${href}">${icon(mark)} ${text}</a>`;

const bell = (who) => html`<div class="notify">
    <button class="bell" type="button" title="Notifications" aria-label="Notifications" aria-expanded="false" aria-controls="notices">${icon('bell')}<b hidden></b></button>
    <section id="notices" aria-labelledby="notices-title" hidden><h2 id="notices-title">Notifications</h2><p>${!who.email ? 'New builds uploaded without logging in' : getsNotices(who) ? 'Builds shared with your teams, and guest uploads' : 'New builds shared with your teams'}</p><div class="list"><p class="none">Loading…</p></div></section>
  </div>
  <script src="/notices.js" defer></script>`;

const appHeader = (current, who) => html`
<header class="sidebar">
  ${brand}
  ${hasBell(who) && bell(who)}
  <button class="menu-button" type="button" aria-expanded="false" aria-controls="site-nav" aria-label="Menu">${icon('menu')}</button>
  <nav id="site-nav" aria-label="Main">
    ${navLink(current, '/admin', 'box', who.can('all') ? 'Builds' : 'My builds')}
    ${opensTeams(who) && navLink(current, '/admin/teams', 'users', 'Tester Teams')}
    ${who.can('upload') ? navLink(current, '/admin/upload', 'upload', 'Upload Build') : navLink(current, '/admin/how-to-test', 'phone', 'How to Test')}
    ${who.can('people') && navLink(current, '/admin/people', 'userCheck', 'People')}
    ${who.role === 'admin' && navLink(current, '/admin/permissions', 'shield', 'Roles & Permissions')}
    ${themeButton}
    ${who.email && html`<a class="me role-${who.role}${current === '/admin/profile' && ' current'}" href="/admin/profile" title="Your profile"><span class="initials" aria-hidden="true">${initials(who.name)}</span><span><strong>${who.name}</strong>${ROLES[who.role]}</span></a>`}
    <form method="post" action="/logout"><button>${icon('logOut')} Sign out</button></form>
  </nav>
</header>`;

/** Shown to an admin who is looking at the site as another role. */
const previewBar = (who) => html`<form class="preview-bar" method="post" action="/admin/preview"><p role="status">${icon('eye')} <span>You’re seeing the site as a <strong>${ROLES[who.preview]}</strong></span></p><button class="secondary small" name="role" value="">Stop preview</button></form>`;

/** The top of a page in the dashboard. */
export const heading = (mark, title, intro) => html`<header class="page-head"><span class="tile">${icon(mark)}</span><div><h1>${title}</h1><p>${intro}</p></div></header>`;

const plainHeader = html`<header class="top"><div class="wrap">${brand}${themeButton}</div></header>`;

const copyright = html`<p class="copyright">© 2026 One Hundred Feet, Inc. All Rights Reserved.</p>`;

const plainFooter = html`<footer class="wrap">${copyright}</footer>`;

/** The homepage's sections are only for visitors: people who are signed in have a page of their own. */
const footer = (who) => html`
<footer class="foot">
  <div class="wrap">
    <div>${brand}<p>Upload. Share. Install.</p></div>
    <nav aria-label="Product"><h2>Product</h2>${!who?.role && html`<a href="/#features">Features</a><a href="/#pricing">Pricing</a>`}<a href="/docs">Documentation</a></nav>
    <nav aria-label="Company"><h2>Company</h2><a href="/about">About Us</a><a href="/contact">Contact</a></nav>
    <nav aria-label="Legal"><h2>Legal</h2><a href="/privacy">Privacy Policy</a><a href="/terms">Terms &amp; Conditions</a></nav>
    ${copyright}
  </div>
</footer>`;

/**
 * A whole page. `kind` picks the surroundings: "site" for public pages, "app" for
 * managing builds, and "plain" for pages testers see.
 * `who` is the person looking (access.js), which "app" pages always need.
 */
export const page = (title, body, { kind = 'plain', who, description, current = '/admin' } = {}) => `<!doctype html>${html`
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${description ? html`<meta name="description" content="${description}">` : html`<meta name="robots" content="noindex">`}
<title>${title}</title>
<link rel="icon" href="/favicon.svg">
<script src="/theme.js"></script>
<link rel="stylesheet" href="/style.css">
<script src="/app.js" defer></script>
<script src="/upload.js" defer></script>
</head>
<body class="${kind}">
${kind === 'site' ? siteHeader(who) : kind === 'app' ? appHeader(current, who) : plainHeader}
<main>${who?.preview && previewBar(who)}${body}</main>
${kind === 'site' ? footer(who) : kind === 'plain' && plainFooter}
</body>
</html>`}`;

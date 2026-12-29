import { date, html } from './html.js';
import { icon } from './icons.js';
import { page } from './layout.js';
import { GROUPS, LIMITED, PERMISSIONS, ROLES, ROLE_ABOUT } from './roles.js';

// The two pages only an admin sees. public/access.js saves each change as it's made.

const heading = (mark, title, intro) => html`<header class="page-head"><span class="tile">${icon(mark)}</span><div><h1>${title}</h1><p>${intro}</p></div></header>`;

const status = html`<p class="saved" role="status" hidden></p>`;
const noScript = html`<noscript><p class="error">Changing this needs JavaScript. Turn it on and reload the page.</p></noscript>`;

const setup = ({ callback, hosted, domain }) => html`
<section class="card setup">
  <h2>Set up Google sign-in first</h2>
  <p>Until then, only the admin password works and nobody can appear here.</p>
  <ol>
    <li>Open <a href="https://console.cloud.google.com/" target="_blank" rel="noopener noreferrer">Google Cloud</a> with your @${domain} account and create a project.</li>
    <li>Set up the consent screen with the audience <strong>Internal</strong>.</li>
    <li>Create an OAuth client of the type <strong>Web application</strong>, with this under Authorized redirect URIs: <span class="address"><code>${callback}</code><button class="secondary small" type="button" data-copy="${callback}">Copy</button></span></li>
    <li>Add its two values ${hosted ? 'in Vercel under Environment Variables and redeploy' : 'to the .env file and restart'}: <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code></li>
  </ol>
</section>`;

const initials = (name) => {
  const words = name.split(/[\s@._-]+/).filter(Boolean);
  return [words[0], words.length > 1 && !name.includes('@') && words.at(-1)].filter(Boolean).map((word) => [...word][0].toUpperCase()).join('');
};

const personCard = (p, who) => {
  const self = p.email === who.email;
  const locked = p.role === 'admin' && who.role !== 'admin'; // only an admin can change an admin
  return html`
<li class="card role-${p.role}${p.blocked && ' blocked'}" data-person="${p.role}">
  <div class="who-person"><span class="initials" aria-hidden="true">${initials(p.name)}</span>
    <div class="about"><strong>${p.name}${self && ' (you)'}</strong><span>${p.email}</span><span>${p.blocked ? html`<b>${icon('lock')} Blocked</b>` : html`Last signed in ${date(p.seen_at)}`}</span></div></div>
  <div class="between">
    <label class="sr" for="role-${p.email}">Role of ${p.name}</label>
    <select id="role-${p.email}" data-role-of="${p.email}" data-name="${p.name}" autocomplete="off"${(self || locked || p.blocked) && html` disabled`}>
      ${Object.entries(ROLES).filter(([key]) => key !== 'admin' || who.role === 'admin' || locked).map(([key, name]) => html`<option value="${key}"${key === p.role && html` selected`}>${name}</option>`)}
    </select>
    <form method="post" action="/admin/people"${!p.blocked && html` data-confirm="Block ${p.name}? They’ll be signed out and can’t sign in again until you unblock them."`}>
      <input type="hidden" name="email" value="${p.email}">
      <button class="${p.blocked ? 'secondary' : 'danger'} small" name="blocked" value="${p.blocked ? '0' : '1'}"${(self || locked) && html` disabled title="${self ? 'You can’t block yourself' : 'Only an Admin can block an Admin'}"`}>${p.blocked ? 'Unblock' : 'Block'}</button>
    </form>
  </div>
</li>`;
};

const roleFilter = (role, name, count) => html`<button type="button"${role && html` class="role-${role}"`} data-show-role="${role}" aria-pressed="${!role}">${name} <span>${count}</span></button>`;

export const peoplePage = (people, { who, google, callback, hosted, domain }) =>
  page('People – BeansShare', html`
<div class="wrap access">
  ${heading('users', 'People', `Everyone who has signed in with their @${domain} account. New people start as Testers.`)}
  ${!google && who.role === 'admin' && setup({ callback, hosted, domain })}
  ${people.length > 0
    ? html`<div class="people-tools">
    <div class="chips" role="group" aria-label="Filter people by role">${roleFilter('', 'Everyone', people.length)}${Object.entries(ROLES).map(([role, name]) => roleFilter(role, name, people.filter((p) => p.role === role).length))}</div>
    <div class="search"><label class="sr" for="people-search">Search people</label>${icon('search')}<input id="people-search" type="search" placeholder="Search people" autocomplete="off"></div>
  </div>
  ${status}${noScript}
  <ul class="people">${people.map((p) => personCard(p, who))}</ul>
  <p id="nobody" hidden>Nobody matches. Try another name or role.</p>`
    : google && html`<div class="empty card">${icon('users')}<h2>Nobody has signed in yet</h2><p>Ask your team to open this site and choose Sign in with Google. They’ll appear here.</p></div>`}
  ${who.role === 'admin' && html`<p class="hint">What each role can do is set under <a href="/admin/permissions">Roles &amp; Permissions</a>. The admin password always works, whoever is on this list.</p>`}
</div>
<script src="/access.js" defer></script>`, { kind: 'app', current: '/admin/people', who });

const toggle = (role, p, on) => html`<td class="role-${role}"><label class="switch"><input type="checkbox" role="switch" data-permission="${p.key}" data-role="${role}" autocomplete="off"${on && html` checked`}><span class="sr">${ROLES[role]}: ${p.name}</span></label></td>`;

/** public/access.js keeps the number and the bar up to date. */
const roleCard = (role, allowed) => {
  const on = PERMISSIONS.filter((p) => allowed[p.key]).length;
  const percent = Math.round((on / PERMISSIONS.length) * 100);
  return html`
<section class="card role-card role-${role}" data-role-card="${role}">
  <div class="role-name"><span class="tile">${icon(ROLE_ABOUT[role].icon)}</span><h2>${ROLES[role]}</h2><span class="enabled"><b>${percent}</b>% enabled</span></div>
  <p>${ROLE_ABOUT[role].text}</p>
  <p class="count"><b>${on}</b> / ${PERMISSIONS.length} permissions</p>
  <progress max="${PERMISSIONS.length}" value="${on}" aria-hidden="true"></progress>
  <form method="post" action="/admin/preview"><button class="secondary small" name="role" value="${role}">${icon('eye')} Preview ${ROLES[role]} Access</button></form>
</section>`;
};

const group = ({ name, about, icon: mark, permissions: listed }, permissions) => html`
<tbody>
  <tr class="group"><th scope="rowgroup" colspan="${LIMITED.length + 1}"><div>${icon(mark)}<div>${name}<span>${about}</span></div></div></th></tr>
  ${listed.map((p) => html`<tr><th scope="row">${p.name}<span>${p.about}</span></th>${LIMITED.map((role) => toggle(role, p, permissions[role][p.key]))}</tr>`)}
</tbody>`;

export const permissionsPage = (permissions, { who }) =>
  page('Roles & Permissions – BeansShare', html`
<div class="wrap access">
  ${heading('shield', 'Roles & Permissions', 'Manage what each role can view and do in BeansShare.')}
  ${status}${noScript}
  <div class="role-cards">${LIMITED.map((role) => roleCard(role, permissions[role]))}</div>
  <div class="between settings-head"><h2>Permission settings</h2><span class="tag">${PERMISSIONS.length} permissions</span></div>
  <div class="card table-card"><table class="permissions">
    <thead><tr><th scope="col">Permission</th>${LIMITED.map((role) => html`<th scope="col" class="role-${role}">${ROLES[role]}</th>`)}</tr></thead>
    ${GROUPS.map((each) => group(each, permissions))}
  </table></div>
  <p class="hint">Each change is saved at once and applies the next time they open a page. Admins can always do everything, and only they can open this page. Build links still open for anyone who has them, signed in or not. Add a password to a build to limit that.</p>
</div>
<script src="/access.js" defer></script>`, { kind: 'app', current: '/admin/permissions', who });

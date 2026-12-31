import { date, html } from './html.js';
import { icon, initials } from './icons.js';
import { heading, page } from './layout.js';
import { isInvited } from './access.js';
import { GROUPS, LIMITED, PERMISSIONS, ROLES, ROLE_ABOUT } from './roles.js';

// The two pages only an admin sees. public/access.js saves each change as it's made.

const status = html`<p class="saved" role="status" hidden></p>`;
const noScript = html`<noscript><p class="error">Changing this needs JavaScript. Turn it on and reload the page.</p></noscript>`;

const setup = ({ callback, hosted, domain }) => html`
<details class="card setup">
  <summary>Let people sign in with Google too (optional)</summary>
  <p>People can already sign in with their email and a password. With Google, they don’t need one, and anyone with an @${domain} account can come in as a Member.</p>
  <ol>
    <li>Open <a href="https://console.cloud.google.com/" target="_blank" rel="noopener noreferrer">Google Cloud</a> with your @${domain} account and create a project.</li>
    <li>Set up the consent screen with the audience <strong>Internal</strong>.</li>
    <li>Create an OAuth client of the type <strong>Web application</strong>, with this under Authorized redirect URIs: <span class="address"><code>${callback}</code><button class="secondary small" type="button" data-copy="${callback}">Copy</button></span></li>
    <li>Add its two values ${hosted ? 'in Vercel under Environment Variables and redeploy' : 'to the .env file and restart'}: <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code></li>
  </ol>
</details>`;

/** The form behind the Add person button. public/access.js sends it. */
const addForm = (who, { open, canMail }) => html`
<form class="card add-person" id="add-person" method="post" action="/admin/people/add"${!open && html` hidden`}>
  <h2>Add a person</h2>
  <div class="pair">
    <div><label for="new-first-name">First name</label><input id="new-first-name" name="first_name" maxlength="40" autocomplete="off" required></div>
    <div><label for="new-last-name">Last name (optional)</label><input id="new-last-name" name="last_name" maxlength="39" autocomplete="off"></div>
  </div>
  <label for="new-email">Email</label><input id="new-email" name="email" type="email" maxlength="254" autocomplete="off" required>
  <fieldset class="role-choice"><legend>Role</legend>
    ${['admin', ...LIMITED].filter((role) => role !== 'admin' || who.role === 'admin').toReversed().map((role) => html`<label class="role-${role}"><input type="radio" name="role" value="${role}"${role === 'tester' && html` checked`}><span><strong>${ROLES[role]}</strong>${ROLE_ABOUT[role]?.text ?? 'Can do everything'}</span></label>`)}
  </fieldset>
  <p class="error" role="alert" hidden></p>
  <div class="row">
    ${canMail && html`<button class="primary" name="how" value="send">${icon('send')} Send invite</button>`}
    <button class="${canMail ? 'secondary' : 'primary'}" name="how" value="copy">${icon('link')} Get invite link</button>
  </div>
  <p class="hint">${canMail ? 'They choose their own password with the link.' : 'They choose their own password with the link. This site can’t send emails yet, so you pass it on.'} It works once and ends in 3 days.</p>
</form>`;

/** The link to pass on, filled in by public/access.js. */
const linkDialog = html`
<dialog id="password-link" aria-labelledby="password-link-title">
  <h2 id="password-link-title"></h2>
  <p></p>
  <label class="sr" for="password-link-field">Link</label>
  <input id="password-link-field" readonly>
  <div class="row"><button class="primary" type="button" data-copy="">Copy link</button><form method="dialog"><button class="secondary">Close</button></form></div>
</dialog>`;

const personMenu = (p, who, { canMail, google }) => {
  const invited = isInvited(p);
  const link = (how, text) => html`<button type="button" data-link="${how}" data-email="${p.email}" data-name="${p.name}">${icon(how === 'send' ? 'send' : 'link')} ${text}</button>`;
  return html`<details class="more"><summary aria-label="More for ${p.name}" title="More">${icon('more')}</summary><div>
    ${!p.blocked && canMail && link('send', invited ? 'Send invite again' : 'Email new password link')}
    ${!p.blocked && (invited || who.role === 'admin') && link('copy', invited ? 'Get invite link' : 'Get new password link')}
    <form method="post" action="/admin/people"${!p.blocked && html` data-confirm="Block ${p.name}? They’ll be signed out and can’t sign in again until you unblock them."`}>
      <input type="hidden" name="email" value="${p.email}"><button name="blocked" value="${p.blocked ? '0' : '1'}">${icon('lock')} ${p.blocked ? 'Unblock' : 'Block'}</button></form>
    <form method="post" action="/admin/people/remove" data-confirm="Remove ${p.name}? Their account is deleted for good. Builds they uploaded stay, and so does their address in Teams.${google && ' They could come back as a Member by signing in with Google, so block them if they shouldn’t.'}">
      <input type="hidden" name="email" value="${p.email}"><button class="danger">${icon('trash')} Remove</button></form>
  </div></details>`;
};

const personCard = (p, who, options) => {
  const self = p.email === who.email;
  const teams = options.teams.filter((team) => team.addresses.includes(p.email));
  const locked = p.role === 'admin' && who.role !== 'admin'; // only an admin can change an admin
  return html`
<li class="card role-${p.role}${p.blocked && ' blocked'}" data-person="${p.role}" data-status="${p.blocked ? 'blocked' : isInvited(p) ? 'invited' : 'joined'}">
  <div class="who-person"><span class="initials" aria-hidden="true">${initials(p.name)}</span>
    <div class="about"><strong>${p.name}${self && ' (you)'}</strong><span>${p.email}</span><span>${p.blocked ? html`<b>${icon('lock')} Blocked</b>` : isInvited(p) ? html`<b class="waiting">${icon('mail')} Invitation pending</b>` : html`Last signed in ${date(p.seen_at)}`}</span>${teams.length > 0 && html`<span class="in-teams"><span class="sr">Teams: </span>${teams.map((team) => html`<i>${team.name}</i>`)}</span>`}</div></div>
  <div class="between">
    <label class="sr" for="role-${p.email}">Role of ${p.name}</label>
    <select id="role-${p.email}" data-role-of="${p.email}" data-name="${p.name}" autocomplete="off"${(self || locked || p.blocked) && html` disabled`}>
      ${Object.entries(ROLES).filter(([key]) => key !== 'admin' || who.role === 'admin' || locked).map(([key, name]) => html`<option value="${key}"${key === p.role && html` selected`}>${name}</option>`)}
    </select>
    ${!self && !locked && html`${personMenu(p, who, options)}`}
  </div>
</li>`;
};

/** One role's people, which its heading hides and shows. public/access.js remembers the closed ones. */
const roleGroup = (role, people, who, options) => {
  const name = ROLES[role];
  return html`
<section class="role-group role-${role}" data-role-group="${role}">
  <details open>
    <summary>${icon('chevron')}<h2>${name}</h2><span class="number"${!people.length && html` hidden`}>${people.length}<span class="sr"> ${people.length === 1 ? 'person' : 'people'}</span></span></summary>
    <ul class="people">${people.map((p) => personCard(p, who, options))}</ul>
    <div class="no-people"${people.length > 0 && html` hidden`}>${icon('users')}<strong>No ${name.toLowerCase()}s added yet</strong><p>Add ${role === 'admin' ? 'an' : 'a'} ${name.toLowerCase()} to your team.</p></div>
  </details>
  ${(role !== 'admin' || who.role === 'admin') && html`<button class="add" type="button" data-add-role="${role}" aria-label="Add ${role === 'admin' ? 'an' : 'a'} ${name}" title="Add ${role === 'admin' ? 'an' : 'a'} ${name}">${icon('plus')}</button>`}
</section>`;
};

const STATUSES = { '': 'Everyone', joined: 'Joined', invited: 'Invitation pending', blocked: 'Blocked' };
const statusFilter = html`
<details class="more status-filter"><summary aria-label="Filter by status" title="Filter by status">${icon('sliders')}</summary>
  <div role="group" aria-label="Show">${Object.entries(STATUSES).map(([key, name]) => html`<button type="button" data-show-status="${key}" aria-pressed="${key ? 'false' : 'true'}">${icon('check')} ${name}</button>`)}</div></details>`;

/** `teams` are the ones the reader may see. Each person's own are shown with their name. */
export const peoplePage = (people, { who, teams, canMail, google, callback, hosted, domain }) =>
  page('People – BeansShare', html`
<div class="wrap access">
  <div class="between people-head">${heading('users', 'People', 'Manage your team and their access.')}
    ${people.length > 0 && html`<button class="primary" type="button" id="add-toggle" aria-expanded="false" aria-controls="add-person">${icon('plus')} Add person</button>`}</div>
  ${status}${noScript}
  ${addForm(who, { open: !people.length, canMail })}
  ${people.length > 0
    ? html`<div class="people-tools">
    <div class="search"><label class="sr" for="people-search">Search people</label>${icon('search')}<input id="people-search" type="search" placeholder="Search people" autocomplete="off"></div>
    ${statusFilter}
  </div>
  <div class="card role-groups">${Object.keys(ROLES).map((role) => roleGroup(role, people.filter((p) => p.role === role), who, { canMail, google, teams }))}</div>
  <p id="nobody" hidden>Nobody matches. Try another name or status.</p>`
    : html`<p class="hint">Nobody has an account yet. People you add appear here.</p>`}
  ${who.role === 'admin' && html`<p class="hint">What each role can do is set under <a href="/admin/permissions">Roles &amp; Permissions</a>. The admin password always works, whoever is on this list.</p>`}
  ${!google && who.role === 'admin' && setup({ callback, hosted, domain })}
  ${linkDialog}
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

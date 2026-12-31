import { html } from './html.js';
import { icon } from './icons.js';
import { page } from './layout.js';
import { seesTeams } from './roles.js';

const DONE = {
  created: 'Team created. Now add its email addresses.',
  renamed: 'Team name changed.',
  deleted: 'Team deleted.',
  added: 'The team’s addresses are saved.',
  edited: 'Address changed.',
  removed: 'Deleted from the team.',
  visitors: 'Setting saved.',
  tested: 'Test email sent. If it doesn’t arrive, check the spam folder.',
};

const setup = (hosted) => html`
<section class="card settings">
  <h2>Set up sending first</h2>
  <p>BeansShare needs an email account to send from. Until it has one, teams are saved but nothing is sent.</p>
  <p>With Gmail or Google Workspace, create an app password in your Google account, then add these ${hosted ? 'in Vercel under Environment Variables and redeploy' : 'to the .env file and restart'}:</p>
  <ul><li><code>SMTP_USER</code>: the full email address</li><li><code>SMTP_PASSWORD</code>: the app password</li></ul>
  <p>For another provider, also set <code>SMTP_HOST</code>, <code>SMTP_PORT</code> and <code>MAIL_FROM</code>.</p>
</section>`;

const MAX_NAME = 40;

const problem = (id, error) => error && html`<p class="error" id="${id}" role="alert">${icon('alert')} ${error}</p>`;
const invalid = (id, error) => error && html` aria-describedby="${id}" aria-invalid="true"`;

const addressRow = (address, i, { id, name, several, members }, { mail, editError, editing, newAddress }) => {
  const at = `edit-${id}-${i}`;
  const open = Boolean(editError) && editing === address;
  return html`<li>${several ? html`<label class="check"><input type="checkbox" name="address" value="${address}" form="remove-${id}" autocomplete="off"> <span>${address}</span></label>` : html`<span>${address}</span>`}${members && html`<form method="post" action="/admin/teams/${id}/change">
      <input type="hidden" name="address" value="${address}">
      ${mail && html`<button name="action" value="test" title="Send a test email" aria-label="Send a test to ${address}">${icon('send')}</button>`}
      <button type="button" title="Edit" aria-label="Edit ${address}" data-toggle="${at}" aria-controls="${at}" aria-expanded="${open}">${icon('pencil')}</button>
      <button class="remove" name="action" value="remove" title="Delete member" aria-label="Delete ${address} from ${name}">${icon('trash')}</button>
    </form>
    <form class="edit" id="${at}" method="post" action="/admin/teams/${id}/change"${!open && html` hidden`}>
      <div class="row"><input name="to" inputmode="email" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="Correct address" value="${open ? newAddress : address}" required${invalid(`${at}-error`, open)}><button class="primary" name="action" value="edit">Save</button></div>
      <input type="hidden" name="address" value="${address}">
      ${problem(`${at}-error`, open && editError)}
    </form>`}</li>`;
};

const nameLabel = (id) => html`<label for="${id}">Team name <span class="star" aria-hidden="true">*</span></label>`;
const nameLength = (name) => html`<p class="hint length" aria-hidden="true"><span>${String(name ?? '').length}</span> / ${MAX_NAME}</p>`;

const teamCard = ({ id, name, addresses }, { who, mail, maxPeople, error, typed, nameError, newName, ...edit }) => {
  const members = who.can('members');
  const several = members && addresses.length > 1; // so there's something to select
  return html`
<section class="card settings" id="${id}">
  <div class="between"><div class="named"><h2>${name}</h2><span class="tag">${addresses.length} ${addresses.length === 1 ? 'person' : 'people'}</span></div>
    ${who.can('editTeams') && html`<form method="post" action="/admin/teams/${id}/delete" data-confirm="Delete the team ${name} and its saved addresses?"><button class="danger small">${icon('trash')} Delete team</button></form>`}
  </div>
  ${who.can('editTeams') && html`<form class="field" method="post" action="/admin/teams/${id}/rename">
    ${nameLabel(`name-${id}`)}
    <div>
      <div class="row"><input id="name-${id}" name="name" maxlength="${MAX_NAME}" autocomplete="off" value="${newName ?? name}" data-saved="${name}" required${invalid(`name-error-${id}`, nameError)}><button class="primary">Save</button></div>
      ${nameLength(newName ?? name)}
      ${problem(`name-error-${id}`, nameError)}
    </div>
  </form>`}
  ${members && html`<form class="field adding" method="post" action="/admin/teams/${id}">
    <label for="emails-${id}">Add email addresses</label>
    <div>
      <div class="row"><input id="emails-${id}" name="emails" inputmode="email" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="ann@example.com, bob@example.com" value="${typed}" aria-describedby="emails-hint-${id}${error && ` error-${id}`}" required${error && html` aria-invalid="true"`}><button class="primary">${icon('plus')} Add</button></div>
      ${problem(`error-${id}`, error)}
      <p class="hint" id="emails-hint-${id}">Separate emails with a comma, and press Enter to add them to the team</p>
    </div>
  </form>
  <div class="field">
    <div>
      <label class="import"><input class="sr" type="file" accept=".csv,.tsv,.txt,text/csv" data-import="import-${id}" data-max="${maxPeople}">Upload CSV file</label>
      <p class="error import-error" role="alert" hidden>${icon('alert')} <span></span></p>
      <form class="found" id="import-${id}" method="post" action="/admin/teams/${id}" hidden>
        <strong role="status"></strong>
        <p class="hint import-note"></p>
        <label for="found-${id}">Addresses to add, one on each line</label>
        <textarea id="found-${id}" name="emails" rows="6" autocapitalize="none" spellcheck="false" required></textarea>
        <div class="row"><button class="primary">${icon('plus')} Add to team</button><button class="text" type="button">Cancel</button></div>
      </form>
    </div>
  </div>`}
  <div class="field">
    <h3>Email addresses</h3>
    <div>${addresses.length
    ? html`${several && html`<form class="select" id="remove-${id}" method="post" action="/admin/teams/${id}/change" data-team="${name}">
      <label class="check"><input type="checkbox" data-all autocomplete="off"> <span>Select all</span></label>
      <strong role="status"></strong>
      <button class="danger small" name="action" value="remove" disabled>${icon('trash')} Delete<span> member</span></button>
    </form>`}
    <ul class="addresses">
      ${addresses.map((address, i) => addressRow(address, i, { id, name, several, members }, { mail, ...edit }))}
    </ul>`
    : html`<p class="none">No addresses yet.${members && ' Add some above.'}</p>`}</div>
  </div>
</section>`;
};

/**
 * Where the admin manages who is sent new links. `mail` is the sending account, if there is one.
 * `error` and `typed` belong to the team `at`, or to the form for a new team.
 * `nameError` and `newName` belong to renaming the team `at`, and `editError` and `newAddress` to its address `editing`.
 */
export const teamsPage = ({ teams, visitors }, { who, mail, hosted, maxPeople, done, error, typed, nameError, newName, editError, editing, newAddress, at }) =>
  page('Teams – BeansShare', html`
<div class="wrap teams">
  <h1>Teams</h1>
  <p class="intro">Group people by department or project, such as QA or Design. When you upload a build, you choose which teams to share it with.</p>
  ${DONE[done] && html`<p class="success" role="status">${icon('success')} ${DONE[done]}</p>`}
  ${who.can('editTeams') && html`<p class="hint"><span class="star">*</span> Required fields</p>`}
  ${!mail && setup(hosted)}
  ${who.can('editTeams') && html`<form class="card settings" method="post" action="/admin/teams">
    <h2>New team</h2>
    <div class="field">
      ${nameLabel('team-name')}
      <div>
        <div class="row"><input id="team-name" name="name" maxlength="${MAX_NAME}" autocomplete="off" placeholder="QA team" value="${!at && typed}" required${!at && invalid('error-new', error)}><button class="primary">${icon('plus')} Create</button></div>
        ${nameLength(!at && typed ? typed : '')}
        ${!at && problem('error-new', error)}
      </div>
    </div>
  </form>`}
  ${seesTeams(who) && teams.map((team) => teamCard(team, { who, mail, maxPeople, ...(at === team.id && { error, typed, nameError, newName, editError, editing, newAddress }) }))}
  ${teams.length > 0 && html`
  <p class="hint">Each person gets their own email and can’t see the others. Someone in several teams gets it once.</p>
  ${who.can('settings') && html`<form class="card settings" method="post" action="/admin/teams/visitors">
    <h2>Links from visitors</h2>
    <label class="check"><input type="checkbox" name="visitors" value="1"${visitors && html` checked`}> Also email links that people create without logging in, to every team</label>
    <p class="hint">Anyone can upload to this site, so strangers’ apps would be emailed to your teams too. Keep this off unless you trust everyone who has the address.</p>
    <button class="secondary">Save</button>
  </form>`}`}
  ${mail && html`<p class="hint">Emails are sent from ${mail.from}.</p>`}
</div>
<script src="/teams.js" type="module"></script>`, { kind: 'app', current: '/admin/teams', who });

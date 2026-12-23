import { html } from './html.js';
import { icon } from './icons.js';
import { page } from './layout.js';

const DONE = {
  created: 'Team created. Now add its email addresses.',
  renamed: 'Team name changed.',
  deleted: 'Team deleted.',
  added: 'Address saved.',
  removed: 'Address removed.',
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

const problem = (id, error) => error && html`<p class="error" id="${id}" role="alert">${icon('alert')} ${error}</p>`;
const invalid = (id, error) => error && html` aria-describedby="${id}" aria-invalid="true"`;

const teamCard = ({ id, name, addresses }, { mail, error, typed, nameError, newName }) => html`
<section class="card settings" id="${id}">
  <div class="between"><h2>${name}</h2>
    <div class="row"><button class="secondary small" type="button" data-toggle="rename-${id}" aria-controls="rename-${id}" aria-expanded="${Boolean(nameError)}">${icon('pencil')} Edit name</button>
    <form method="post" action="/admin/teams/${id}/delete" data-confirm="Delete the team ${name} and its saved addresses?"><button class="danger small">${icon('trash')} Delete team</button></form></div>
  </div>
  <form class="rename" id="rename-${id}" method="post" action="/admin/teams/${id}/rename"${!nameError && html` hidden`}>
    <label for="name-${id}">Team name</label>
    <div class="row"><input id="name-${id}" name="name" maxlength="40" autocomplete="off" value="${newName ?? name}" required${invalid(`name-error-${id}`, nameError)}><button class="primary">Save</button></div>
    ${problem(`name-error-${id}`, nameError)}
  </form>
  ${addresses.length
    ? html`<ul class="addresses">
    ${addresses.map((address) => html`<li><span>${address}</span><form method="post" action="/admin/teams/${id}/change">
      <input type="hidden" name="address" value="${address}">
      ${mail && html`<button class="secondary small" name="action" value="test" aria-label="Send a test to ${address}">Send test</button>`}
      <button class="danger small remove" name="action" value="remove" title="Remove" aria-label="Remove ${address} from ${name}">${icon('trash')}</button>
    </form></li>`)}
  </ul>`
    : html`<p>No addresses yet.</p>`}
  <form method="post" action="/admin/teams/${id}">
    <label for="emails-${id}">Add email addresses</label>
    <div class="row"><input id="emails-${id}" name="emails" inputmode="email" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="tester@example.com" value="${typed}" required${invalid(`error-${id}`, error)}><button class="primary">${icon('plus')} Add</button></div>
    ${problem(`error-${id}`, error)}
    <p class="hint">To add several, separate them with commas.</p>
  </form>
</section>`;

/**
 * Where the admin manages who is sent new links. `mail` is the sending account, if there is one.
 * `error` and `typed` belong to the team `at`, or to the form for a new team.
 * `nameError` and `newName` belong to renaming the team `at`.
 */
export const teamsPage = ({ teams, visitors }, { mail, hosted, done, error, typed, nameError, newName, at }) =>
  page('Teams – BeansShare', html`
<div class="wrap teams">
  <h1>Teams</h1>
  <p class="intro">When you create a link, it’s emailed to the teams you choose.</p>
  ${DONE[done] && html`<p class="success" role="status">${icon('success')} ${DONE[done]}</p>`}
  ${!mail && setup(hosted)}
  <form class="card settings" method="post" action="/admin/teams">
    <h2>New team</h2>
    <label for="team-name">Team name</label>
    <div class="row"><input id="team-name" name="name" maxlength="40" autocomplete="off" placeholder="QA team" value="${!at && typed}" required${!at && invalid('error-new', error)}><button class="primary">${icon('plus')} Create</button></div>
    ${!at && problem('error-new', error)}
  </form>
  ${teams.map((team) => teamCard(team, { mail, ...(at === team.id && { error, typed, nameError, newName }) }))}
  ${teams.length > 0 && html`
  <p class="hint">Each person gets their own email and can’t see the others. Someone in several teams gets it once.</p>
  <form class="card settings" method="post" action="/admin/teams/visitors">
    <h2>Links from visitors</h2>
    <label class="check"><input type="checkbox" name="visitors" value="1"${visitors && html` checked`}> Also email links that people create without logging in, to every team</label>
    <p class="hint">Anyone can upload to this site, so strangers’ apps would be emailed to your teams too. Keep this off unless you trust everyone who has the address.</p>
    <button class="secondary">Save</button>
  </form>`}
  ${mail && html`<p class="hint">Emails are sent from ${mail.from}.</p>`}
</div>`, { kind: 'app', current: '/admin/teams' });

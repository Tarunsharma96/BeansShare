import { html } from './html.js';
import { icon } from './icons.js';

// What a build is for, and which client. Only the admin sets and sees these.

const TYPES = {
  bug: { name: 'Bug', icon: 'bug' },
  feature: { name: 'Feature', icon: 'sparkles' },
  improvement: { name: 'Improvement', icon: 'trendingUp' },
};
const MAX_CLIENT = 60;

const typeLabel = (type) => html`<span class="kind ${type}">${icon(TYPES[type].icon)} ${TYPES[type].name}</span>`;

/** The labels shown under the app's name. `more` is put after them. */
export const labels = ({ type, client }, more) =>
  (type || client || more) && html`<div class="labels">${type && typeLabel(type)}${client && html`<span class="kind client" title="Client: ${client}">${icon('briefcase')}<span class="sr">Client:</span> <span>${client}</span></span>`}${more}</div>`;

export const labelFields = ({ type, client } = {}) => html`
<fieldset class="choices"><legend>Build type (only you see this)</legend>
  <label class="check"><input type="radio" name="type" value=""${!type && html` checked`}> None</label>
  ${Object.keys(TYPES).map((key) => html`<label class="check"><input type="radio" name="type" value="${key}"${key === type && html` checked`}> ${typeLabel(key)}</label>`)}
</fieldset>
<label class="check switch"><input type="checkbox" role="switch" name="for_client" value="1" data-shows="client-name"${client && html` checked`}> For a client</label>
<div id="client-name"${!client && html` hidden`}>
  <label for="client">Client name</label>
  <input id="client" name="client" maxlength="${MAX_CLIENT}" autocomplete="off" placeholder="Acme Inc." value="${client}" pattern=".*\\S.*" title="Enter the client’s name" required${!client && html` disabled`}>
</div>`;

/** Reads the labels from a submitted form. */
export function readLabels(body) {
  const { type, for_client: forClient, client } = body ?? {};
  return {
    type: typeof type === 'string' && Object.hasOwn(TYPES, type) ? type : null,
    client: (forClient && typeof client === 'string' && client.replace(/\s+/g, ' ').trim().slice(0, MAX_CLIENT)) || null,
  };
}

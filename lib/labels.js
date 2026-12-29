import { html } from './html.js';
import { icon } from './icons.js';

// What a build is for, and which client. Only people who manage builds set and see these.

const TYPES = {
  bug: { name: 'Bug', icon: 'bug' },
  feature: { name: 'Feature', icon: 'sparkles' },
  improvement: { name: 'Improvement', icon: 'trendingUp' },
};
const CUSTOM = 'custom'; // the choice that lets the admin type a label (`tag`) instead
const MAX_TAG = 30;
const MAX_CLIENT = 60;

const typeLabel = (type) => html`<span class="kind ${type}">${icon(TYPES[type].icon)} ${TYPES[type].name}</span>`;
const tagLabel = (text) => html`<span class="kind custom" title="${text}">${icon('tag')} <span>${text}</span></span>`;

/** The labels shown under the app's name. `more` is put after them. */
export const labels = ({ type, tag, client }, more) =>
  (type || tag || client || more) && html`<div class="labels">${type && typeLabel(type)}${tag && tagLabel(tag)}${client && html`<span class="kind client" title="Client: ${client}">${icon('briefcase')}<span class="sr">Client:</span> <span>${client}</span></span>`}${more}</div>`;

/** The different values of a typed label, in their newest spelling. */
const inUse = (builds, key) =>
  [...new Map(builds.filter((b) => b[key]).reverse().map((b) => [b[key].toLowerCase(), b[key]])).values()].sort((a, b) => a.localeCompare(b));

/** A menu that shows only the builds with one label. It lists the labels in use. */
export function labelFilter(builds) {
  const types = Object.keys(TYPES).filter((type) => builds.some((b) => b.type === type));
  const tags = inUse(builds, 'tag');
  const clients = inUse(builds, 'client');
  if (!types.length && !tags.length && !clients.length) return null;
  return html`<label class="sr" for="label-filter">Show</label><select id="label-filter" autocomplete="off">
    <option value="">All labels</option>
    ${types.length > 0 && html`<optgroup label="Build type">${types.map((type) => html`<option value="type:${type}">${TYPES[type].name}</option>`)}</optgroup>`}
    ${tags.length > 0 && html`<optgroup label="Your labels">${tags.map((tag) => html`<option value="tag:${tag.toLowerCase()}">${tag}</option>`)}</optgroup>`}
    ${clients.length > 0 && html`<optgroup label="Client">${clients.map((client) => html`<option value="client:${client.toLowerCase()}">${client}</option>`)}</optgroup>`}
  </select>`;
}

export const labelFields = ({ type, tag, client } = {}) => html`
<fieldset class="choices"><legend>Build type (testers don’t see this)</legend>
  <label class="check"><input type="radio" name="type" value=""${!type && !tag && html` checked`}> None</label>
  ${Object.keys(TYPES).map((key) => html`<label class="check"><input type="radio" name="type" value="${key}"${key === type && html` checked`}> ${typeLabel(key)}</label>`)}
  <label class="check add"><input class="sr" type="radio" name="type" value="${CUSTOM}" data-shows="custom-tag"${tag && html` checked`}> <span class="kind custom">${icon('plus')} Add Label</span></label>
</fieldset>
<div id="custom-tag"${!tag && html` hidden`}>
  <label for="tag">Label name</label>
  <input id="tag" name="tag" maxlength="${MAX_TAG}" autocomplete="off" placeholder="Hotfix" value="${tag}" pattern=".*\\S.*" title="Enter a name for the label" required${!tag && html` disabled`}>
</div>
<label class="check switch"><input type="checkbox" role="switch" name="for_client" value="1" data-shows="client-name"${client && html` checked`}> For a client</label>
<div id="client-name"${!client && html` hidden`}>
  <label for="client">Client name</label>
  <input id="client" name="client" maxlength="${MAX_CLIENT}" autocomplete="off" placeholder="Acme Inc." value="${client}" pattern=".*\\S.*" title="Enter the client’s name" required${!client && html` disabled`}>
</div>`;

const typed = (value, max) => (typeof value === 'string' && value.replace(/\s+/g, ' ').trim().slice(0, max)) || null;

/** Reads the labels from a submitted form. */
export function readLabels(body) {
  const { type, tag, for_client: forClient, client } = body ?? {};
  return {
    type: typeof type === 'string' && Object.hasOwn(TYPES, type) ? type : null,
    tag: type === CUSTOM ? typed(tag, MAX_TAG) : null,
    client: forClient ? typed(client, MAX_CLIENT) : null,
  };
}

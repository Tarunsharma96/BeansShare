import { addressCode } from './auth.js';
import { getPerson } from './access.js';
import { html } from './html.js';
import { icon } from './icons.js';

// Who uploaded each build. Only people who work with builds see this, never testers.

const SHARED = { key: 'admin', name: 'Admin', group: 'other' }; // the shared admin password belongs to nobody
const VISITOR = { key: 'visitor', name: 'Visitor', group: 'other' };

/**
 * Finds the uploader of each of `builds`, as a function of the build. Null if `who` doesn't get to know.
 * Names are looked up each time, so a changed name shows on older builds too.
 */
export async function findUploaders(builds, who) {
  if (!who.can('all') && !who.can('upload')) return null;
  const emails = [...new Set(builds.map((b) => b.uploaded_by).filter(Boolean))];
  const people = new Map(await Promise.all(emails.map(async (email) => {
    const person = await getPerson(email);
    // Someone who was removed is known only by their address.
    return [email, { key: addressCode(email), name: person?.name ?? email.split('@')[0], group: person?.role ?? 'gone', me: email === who.email }];
  })));
  return (build) => (build.visitor ? VISITOR : people.get(build.uploaded_by) ?? SHARED);
}

export const uploaderLine = ({ name, me }) => html`<span class="by" title="Uploaded by ${name}">${icon('user')}<span class="sr">Uploaded by</span> <span>${name}${me && ' (you)'}</span></span>`;

const GROUPS = { developer: 'Developers', manager: 'Managers', admin: 'Admins', tester: 'Testers', member: 'Members', gone: 'No longer here', other: 'Others' };

/** A menu that shows only the builds one person uploaded, starting with the reader's own. */
export function uploaderFilter(builds, uploaderOf, who) {
  const found = new Map();
  for (const build of builds) {
    const each = uploaderOf(build);
    found.set(each.key, { ...each, count: (found.get(each.key)?.count ?? 0) + 1 });
  }
  if (found.size < 2 && !who.email) return null; // nothing to choose from
  const others = [...found.values()].filter((each) => !each.me).sort((a, b) => a.name.localeCompare(b.name));
  const mine = [...found.values()].find((each) => each.me);
  return html`<label class="sr" for="uploader-filter">Uploaded by</label><select id="uploader-filter" autocomplete="off">
    <option value="">All uploaders</option>
    ${who.email && html`<option value="${addressCode(who.email)}">Uploaded by me (${mine?.count ?? 0})</option>`}
    ${Object.entries(GROUPS).map(([group, title]) => {
      const members = others.filter((each) => each.group === group);
      return members.length > 0 && html`<optgroup label="${title}">${members.map(({ key, name, count }) => html`<option value="${key}">${name} (${count})</option>`)}</optgroup>`;
    })}
  </select>`;
}

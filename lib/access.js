import crypto from 'node:crypto';
import * as auth from './auth.js';
import { store } from './builds.js';
import { readTeams } from './emails.js';
import { BuildError } from './parse.js';
import { LIMITED, PERMISSIONS, ROLES } from './roles.js';

// people/{code}.json         someone who has signed in with Google
// settings/permissions.json  what each role can do, where it differs from roles.js

const PEOPLE = 'people/';
const SETTINGS = 'settings/permissions.json';
const personKey = (email) => `${PEOPLE}${crypto.createHash('sha256').update(email).digest('base64url')}.json`;

const decode = (object) => object && JSON.parse(object.body.toString('utf8'));

/** Saves what `change` makes of the current value (null if there is none), retrying if someone else saved in between. */
async function update(key, change) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const object = await store.get(key);
    const next = change(decode(object));
    if (await store.put(key, Buffer.from(JSON.stringify(next)), object ? { ifMatch: object.etag } : { ifNew: true })) return next;
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 50 * 2 ** attempt));
  }
  throw new Error('Could not save: too many changes at once');
}

// ---- Permissions ----

/** Returns { manager: { all: true, … }, developer: { … }, tester: { … } }. */
export async function readPermissions() {
  const saved = decode(await store.get(SETTINGS));
  return Object.fromEntries(LIMITED.map((role) => [role, Object.fromEntries(PERMISSIONS.map((p) => [p.key, saved?.[role]?.[p.key] ?? p.on.includes(role)]))]));
}

export async function setPermission(role, key, on) {
  if (!LIMITED.includes(role) || !PERMISSIONS.some((p) => p.key === key)) throw new BuildError('There’s no such permission. Reload the page.');
  await update(SETTINGS, (saved) => ({ ...saved, [role]: { ...saved?.[role], [key]: on } }));
}

// ---- People ----

const getPerson = async (email) => decode(await store.get(personKey(email)));

/** Everyone who has signed in, by name. */
export async function listPeople() {
  const people = await Promise.all((await store.list(PEOPLE)).map(async (key) => decode(await store.get(key))));
  return people.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name) || a.email.localeCompare(b.email));
}

/** Remembers a sign-in. Someone new starts as a Tester. */
export const rememberPerson = ({ email, name }) =>
  update(personKey(email), (person) => ({ role: 'tester', blocked: false, joined_at: Date.now(), ...person, email, name: name || email, seen_at: Date.now() }));

/** `by` is who is changing it. Only an admin can make someone an admin, or change one. */
export async function changePerson(email, { role, blocked }, by) {
  if (role !== undefined && !Object.hasOwn(ROLES, role)) throw new BuildError('There’s no such role. Reload the page.');
  if (!(await getPerson(email))) throw new BuildError('This person hasn’t signed in yet. Reload the page.');
  await update(personKey(email), (person) => {
    if (by.role !== 'admin' && (role === 'admin' || person.role === 'admin')) throw new BuildError('Only an Admin can add or change an Admin.');
    return { ...person, ...(role !== undefined && { role }), ...(blocked !== undefined && { blocked }) };
  });
}

// ---- Who is asking ----

/**
 * Says who sent a request:
 *   role     admin, manager, developer, tester, or null for someone who isn't signed in
 *   can(key) whether they have a permission from roles.js
 *   sees     whether a build is in their list
 *   owner    really an admin, even while previewing another role
 *   email    known only if they signed in with Google
 */
async function identify(req) {
  const email = auth.personOf(req);
  const person = email && (await getPerson(email));
  const known = person && !person.blocked ? person : null;
  const owner = auth.hasAdminPassword(req) || known?.role === 'admin';
  const preview = owner && LIMITED.includes(auth.previewOf(req)) ? auth.previewOf(req) : null;
  const role = preview ?? (owner ? 'admin' : (known?.role ?? null));
  const allowed = LIMITED.includes(role) ? (await readPermissions())[role] : null;
  const can = (key) => role === 'admin' || Boolean(allowed?.[key]);

  let mine; // the ids of their teams, read once and only if needed
  async function sees(build) {
    if (can('all')) return true;
    if (preview) return build.shared_teams?.length > 0 || build.shared_with?.length > 0; // what testers have, whichever team they're in
    if (!known) return false;
    if (build.uploaded_by === known.email || build.shared_with?.includes(auth.addressCode(known.email))) return true;
    if (!build.shared_teams?.length) return false;
    mine ??= readTeams().then(({ teams }) => teams.filter((team) => team.addresses.includes(known.email)).map((team) => team.id));
    const ids = await mine;
    return build.shared_teams.some((id) => ids.includes(id));
  }
  return { role, can, sees, owner, preview, email: known?.email ?? null, name: known?.name ?? null };
}

/** Works it out once per request, and only for requests that need it. */
export const whoIs = (req) => (req.who ??= identify(req));

/** Whether they can open a locked or expired build, because they could change its password or expiry date. */
export async function manages(who, build) {
  const expired = build.expires_at && build.expires_at < Date.now();
  return (!expired || who.can('expiry')) && (!build.password_hash || who.can('edit')) && (await who.sees(build));
}

export async function visibleTo(who, builds) {
  const seen = await Promise.all(builds.map((build) => who.sees(build)));
  return builds.filter((build, i) => seen[i]);
}

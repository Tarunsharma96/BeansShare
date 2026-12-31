import crypto from 'node:crypto';
import * as auth from './auth.js';
import { isEmail, store } from './builds.js';
import { readTeams } from './emails.js';
import { BuildError } from './parse.js';
import { LIMITED, PERMISSIONS, ROLES } from './roles.js';

// people/{code}.json         someone with an account
// settings/permissions.json  what each role can do, where it differs from roles.js

const PEOPLE = 'people/';
const SETTINGS = 'settings/permissions.json';
const MAX_ACCOUNTS = 200;
const HOUR = 60 * 60 * 1000;
/** Stands for someone's address in file names and links. */
export const codeOf = (email) => crypto.createHash('sha256').update(email).digest('base64url');
const personKey = (email) => `${PEOPLE}${codeOf(email)}.json`;
const newStamp = () => crypto.randomBytes(12).toString('base64url');
const readEmail = (text) => String(text ?? '').trim().toLowerCase();

const decode = (object) => object && JSON.parse(object.body.toString('utf8'));

/** Saves what `change` makes of the current value (null if there is none), retrying if someone else saved in between. Undefined leaves it alone. */
async function update(key, change) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const object = await store.get(key);
    const next = change(decode(object));
    if (next === undefined) return null;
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

export const getPerson = async (email) => decode(await store.get(personKey(email)));
export const hasAccount = async (email) => Boolean(await getPerson(email));

/** Whether they were added but haven't come in yet. */
export const isInvited = (person) => !person.seen_at;

/** Everyone with an account, by name. */
export async function listPeople() {
  const people = await Promise.all((await store.list(PEOPLE)).map(async (key) => decode(await store.get(key))));
  return people.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name) || a.email.localeCompare(b.email));
}

/** Remembers a sign-in with Google. Someone new starts as a Member. A name they already have here stays, since they can change it. */
export const rememberPerson = ({ email, name }) =>
  update(personKey(email), (person) => ({ role: 'member', blocked: false, joined_at: Date.now(), stamp: newStamp(), ...person, email, name: person?.name || name || email, seen_at: Date.now() }));

function checkRole(role) {
  if (!Object.hasOwn(ROLES, role ?? '')) throw new BuildError('Choose a role from the list.');
}

/** `by` is who is asking. Only an admin can add an admin or change one, and nobody changes themselves. */
function checkChange(person, by, role) {
  if (!person) throw new BuildError('This person is no longer here. Reload the page.');
  if (person.email === by.email) throw new BuildError('You can’t change your own access. Ask another admin.');
  if (by.role !== 'admin' && (role === 'admin' || person.role === 'admin')) throw new BuildError('Only an Admin can add or change an Admin.');
}

const readName = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

/** Joins the two boxes of a form. Only the first name is needed. */
function fullName({ first_name: first, last_name: last }, missing) {
  if (!readName(first)) throw new BuildError(missing);
  return readName(`${readName(first)} ${readName(last)}`);
}

/** Adds someone, who then chooses a password with a link from `passwordLink`. */
export async function addPerson({ email, role, ...names }, by) {
  const person = { name: fullName(names, 'Enter their first name.'), email: readEmail(email) };
  if (!isEmail(person.email)) throw new BuildError(person.email ? 'That isn’t a complete email address.' : 'Enter their email address.');
  checkRole(role);
  if (by.role !== 'admin' && role === 'admin') throw new BuildError('Only an Admin can add or change an Admin.');
  if ((await store.list(PEOPLE)).length >= MAX_ACCOUNTS) throw new BuildError(`You can have up to ${MAX_ACCOUNTS} people. Remove someone first.`);
  return update(personKey(person.email), (existing) => {
    if (existing) throw new BuildError(`${person.email} already has an account.`);
    return { ...person, role, blocked: false, joined_at: Date.now(), stamp: newStamp() };
  });
}

export async function changePerson(email, { role, blocked }, by) {
  if (role !== undefined) checkRole(role);
  await update(personKey(email), (person) => {
    checkChange(person, by, role);
    return { ...person, ...(role !== undefined && { role }), ...(blocked !== undefined && { blocked }) };
  });
}

/** Someone changing their own name. */
export async function rename(email, names) {
  const name = fullName(names, 'Enter your first name.');
  await update(personKey(email), (person) => (person ? { ...person, name } : undefined));
}

export async function removePerson(email, by) {
  const person = await getPerson(email);
  checkChange(person, by);
  await store.delete(personKey(email));
  return person;
}

// ---- Passwords ----

const INVITE_DAYS = 3;
const linkTo = (person) => auth.passwordToken(codeOf(person.email), person, isInvited(person) ? INVITE_DAYS * 24 * HOUR : HOUR);

/**
 * Makes the last part of the link with which `email` chooses a password, for `by` to pass on.
 * With `copy`, `by` gets to see it. Whoever has it can sign in as that person, so once someone
 * has joined, only an admin can.
 */
export async function passwordLink(email, by, { copy } = {}) {
  const person = await getPerson(email);
  checkChange(person, by);
  if (person.blocked) throw new BuildError(`${person.name} is blocked. Unblock them first.`);
  if (copy && !isInvited(person) && by.role !== 'admin') throw new BuildError('Only an Admin can copy this link. You can email it to them instead.');
  return { person, token: linkTo(person), invited: isInvited(person) };
}

const MAX_FORGOTTEN = 3; // emails an hour to one person

/** The same for someone who asked for it themselves, or null if they can't have one now. */
export async function forgottenLink(text) {
  const email = readEmail(text);
  if (!(await getPerson(email))) return null;
  let person = null;
  await update(personKey(email), (current) => {
    const recent = (current?.forgot_at ?? []).filter((at) => at > Date.now() - HOUR);
    person = current && !current.blocked && recent.length < MAX_FORGOTTEN ? current : null;
    return person ? { ...current, forgot_at: [...recent, Date.now()] } : undefined;
  });
  return person && { person, token: auth.passwordToken(codeOf(email), person, HOUR), invited: false };
}

/** Who a link is for, or null if it has ended, was used or is made up. */
export async function personOfLink(token) {
  const code = token.split('.')[0];
  if (!/^[\w-]{43}$/.test(code)) return null;
  const person = decode(await store.get(`${PEOPLE}${code}.json`));
  return person && !person.blocked && auth.checkPasswordToken(code, person, token) ? person : null;
}

/** Saves the password chosen with a link, and returns the person. Null if the link was used in the meantime. */
export async function choosePassword(person, password) {
  const password_hash = auth.hashPassword(password);
  return update(personKey(person.email), (current) =>
    current?.stamp === person.stamp && !current.blocked ? { ...current, password_hash, stamp: newStamp(), seen_at: Date.now(), forgot_at: undefined } : undefined);
}

// Checked when there's no such account, so that takes as long and doesn't give it away.
const nobody = auth.hashPassword(newStamp());

/** Returns the person, or null if the address or password is wrong. */
export async function checkLogin(email, password) {
  const person = await getPerson(readEmail(email));
  const right = auth.checkPassword(password ?? '', person?.password_hash ?? nobody);
  if (!right || !person?.password_hash) return null;
  if (person.blocked) return person;
  return update(personKey(person.email), (current) => (current ? { ...current, seen_at: Date.now() } : undefined));
}

// ---- Who is asking ----

/**
 * Says who sent a request:
 *   role     admin, manager, developer, tester, or null for someone who isn't signed in
 *   can(key) whether they have a permission from roles.js
 *   sees     whether a build is in their list
 *   owner    really an admin, even while previewing another role
 *   email    known only if they signed in with their own account
 */
async function identify(req) {
  const email = auth.claimedEmail(req);
  const person = email && (await getPerson(email));
  const known = person && !person.blocked && auth.isPerson(req, person) ? person : null;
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

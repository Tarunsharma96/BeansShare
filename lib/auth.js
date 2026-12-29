import crypto from 'node:crypto';
import { config } from './config.js';

const HOUR = 60 * 60 * 1000;

const sign = (text) => crypto.createHmac('sha256', config.secret).update(text).digest('base64url');

export function same(a, b) {
  const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

/** A signed, expiring grant for `scope`. The scope itself is not included in the token. */
export function createToken(scope, ttl) {
  const expires = Date.now() + ttl;
  return `${expires}.${sign(`${scope}|${expires}`)}`;
}

export function checkToken(scope, token) {
  const [expires, signature] = String(token ?? '').split('.');
  return Boolean(signature) && Number(expires) > Date.now() && same(signature, sign(`${scope}|${expires}`));
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(password, salt, 32).toString('hex')}`;
}

export function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  return same(crypto.scryptSync(String(password), salt, 32).toString('hex'), hash);
}

export const checkAdminPassword = (password) => same(password ?? '', config.adminPassword);

function cookie(req, name) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, value] = part.trim().split('=');
    if (key === name) return value;
  }
}

const setCookie = (req, res, name, value, maxAge, path = '/') =>
  res.cookie(name, value, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge, path });

// Scopes include the password, so changing it revokes everything issued before.
const adminScope = () => `admin|${config.adminPassword}`;
const buildScope = (build) => `build|${build.id}|${build.password_hash ?? ''}`;

export function signIn(req, res) {
  res.clearCookie('preview'); // left from last time, it would hide the admin's own pages
  setCookie(req, res, 'session', createToken(adminScope(), 30 * 24 * HOUR), 30 * 24 * HOUR);
}
export function signOut(res) {
  for (const name of ['session', 'person', 'preview']) res.clearCookie(name);
}
export const hasAdminPassword = (req) => checkToken(adminScope(), cookie(req, 'session'));

/** A signed, expiring note of an email address, for one `scope`. */
export const createEmailToken = (scope, email, ttl) => `${Buffer.from(email).toString('base64url')}.${createToken(`${scope}|${email}`, ttl)}`;
export function readEmailToken(scope, token) {
  const [name, ...rest] = String(token ?? '').split('.');
  const email = Buffer.from(name, 'base64url').toString();
  return checkToken(`${scope}|${email}`, rest.join('.')) ? email : null;
}

// People who signed in with Google. The cookie says only who they are: what they can do is looked up each time.
const PERSON_DAYS = 7;
export function signInPerson(req, res, email) {
  res.clearCookie('preview');
  setCookie(req, res, 'person', createEmailToken('person', email, PERSON_DAYS * 24 * HOUR), PERSON_DAYS * 24 * HOUR);
}
export const personOf = (req) => readEmailToken('person', cookie(req, 'person'));

/** What the browser has to remember while someone is at Google. */
export const rememberSignIn = (req, res, memory) => setCookie(req, res, 'google', memory, HOUR / 6, '/auth/google');
export function recallSignIn(req, res) {
  res.clearCookie('google', { path: '/auth/google' });
  return cookie(req, 'google');
}

/** The role an admin is looking at the site as. It counts only for admins, and can only take things away. */
export const previewOf = (req) => cookie(req, 'preview');
export const setPreview = (req, res, role) => (role ? setCookie(req, res, 'preview', role, 2 * HOUR) : res.clearCookie('preview'));

/** Stands for an address a build was emailed to, so that person can find it without the address being stored. */
export const addressCode = (email) => sign(`address|${email}`).slice(0, 16);

export const unlock = (req, res, build) =>
  setCookie(req, res, 'unlock', createToken(buildScope(build), 24 * HOUR), 24 * HOUR, `/b/${build.id}`);

/** iOS downloads builds outside the browser, without cookies, so its links carry a token. */
export const installToken = (build) => createToken(buildScope(build), 2 * HOUR);

export const canOpen = (req, build) =>
  !build.password_hash ||
  checkToken(buildScope(build), cookie(req, 'unlock')) ||
  checkToken(buildScope(build), req.query.t);

// Without cookies, the link also has to say who is installing, if they signed in.
export const installerToken = (build, email) => createEmailToken(`installer|${build.id}`, email, 2 * HOUR);
export const installerOf = (build, token) => readEmailToken(`installer|${build.id}`, token);

/** Lets a visitor email the link of the build they just uploaded, and only that one. */
export const emailKey = (id) => createToken(`email|${id}`, 24 * HOUR);
export const canEmail = (id, key) => checkToken(`email|${id}`, key);

/** Stands for a visitor's address, so upload limits don't need the address itself stored. */
export const visitorId = (req) => sign(`visitor|${req.ip}`).slice(0, 16);

/** Slows down password guessing, feedback spam and failing uploads: 10 tries per key every 15 minutes. */
const failures = new Map();
setInterval(() => {
  for (const [key, entry] of failures) if (entry.until < Date.now()) failures.delete(key);
}, HOUR).unref();

export const isBlocked = (key) => {
  const entry = failures.get(key);
  return Boolean(entry) && entry.until > Date.now() && entry.count >= 10;
};
export function recordFailure(key) {
  const entry = failures.get(key);
  if (!entry || entry.until < Date.now()) failures.set(key, { count: 1, until: Date.now() + HOUR / 4 });
  else entry.count++;
}

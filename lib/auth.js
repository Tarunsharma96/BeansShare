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

export const signIn = (req, res) => setCookie(req, res, 'session', createToken(adminScope(), 30 * 24 * HOUR), 30 * 24 * HOUR);
export const signOut = (res) => res.clearCookie('session');
export const isAdmin = (req) => checkToken(adminScope(), cookie(req, 'session'));

export const unlock = (req, res, build) =>
  setCookie(req, res, 'unlock', createToken(buildScope(build), 24 * HOUR), 24 * HOUR, `/b/${build.id}`);

/** iOS downloads builds outside the browser, without cookies, so its links carry a token. */
export const installToken = (build) => createToken(buildScope(build), 2 * HOUR);

export const canOpen = (req, build) =>
  !build.password_hash ||
  isAdmin(req) ||
  checkToken(buildScope(build), cookie(req, 'unlock')) ||
  checkToken(buildScope(build), req.query.t);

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

import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { BuildError } from './parse.js';
import { isEmail, store } from './builds.js';
import { config } from './config.js';
import { html, size } from './html.js';
import { linkEnds, version } from './views.js';

// Teams are the people who are sent new links. Only the admin can change them.

const KEY = 'settings/teams.json';
const MAX_TEAMS = 20;
const MAX_PEOPLE = 100; // in all teams together, so sending never takes too long

const people = (teams) => [...new Set(teams.flatMap((team) => team.addresses))];

/** Returns { teams: [{ id, name, addresses }], visitors }. `visitors` says whether visitors' links are emailed too. */
export async function readTeams() {
  const object = await store.get(KEY);
  return { teams: [], visitors: false, ...(object && JSON.parse(object.body.toString('utf8'))), etag: object?.etag };
}

async function save(change) {
  const { etag, ...current } = await readTeams();
  if (await store.put(KEY, Buffer.from(JSON.stringify({ ...current, ...change(current) })), { ifMatch: etag })) return;
  throw new BuildError('Someone else changed the teams at the same time. Try again.');
}

function teamName(text) {
  const name = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!name) throw new BuildError('Enter a team name.');
  return name;
}

function checkUnused(name, teams) {
  if (teams.some((team) => team.name.toLowerCase() === name.toLowerCase())) throw new BuildError(`There’s already a team called ${name}.`);
}

export async function createTeam(text) {
  const name = teamName(text);
  const id = crypto.randomBytes(8).toString('base64url');
  await save(({ teams }) => {
    checkUnused(name, teams);
    if (teams.length >= MAX_TEAMS) throw new BuildError(`You can have up to ${MAX_TEAMS} teams.`);
    return { teams: [...teams, { id, name, addresses: [] }] };
  });
  return id;
}

export async function renameTeam(id, text) {
  const name = teamName(text);
  await save(({ teams }) => {
    checkUnused(name, teams.filter((team) => team.id !== id));
    return { teams: teams.map((team) => (team.id === id ? { ...team, name } : team)) };
  });
}

export const deleteTeam = (id) => save(({ teams }) => ({ teams: teams.filter((team) => team.id !== id) }));

const changeAddresses = (id, change) =>
  save(({ teams }) => {
    const next = teams.map((team) => (team.id === id ? { ...team, addresses: change(team.addresses) } : team));
    if (people(next).length > Math.max(MAX_PEOPLE, people(teams).length)) throw new BuildError(`Your teams can have up to ${MAX_PEOPLE} people in total.`);
    return { teams: next };
  });

/** Adds one address or several, separated by commas, spaces or new lines. */
export async function addAddresses(id, text) {
  const added = String(text ?? '').split(/[\s,;]+/).filter(Boolean).map((address) => address.toLowerCase());
  if (!added.length) throw new BuildError('Enter an email address.');
  const wrong = added.find((address) => !isEmail(address));
  if (wrong) throw new BuildError(`“${wrong.slice(0, 80)}” isn’t a complete email address.`);
  await changeAddresses(id, (addresses) => [...new Set([...addresses, ...added])]);
}

export const removeAddress = (id, address) => changeAddresses(id, (addresses) => addresses.filter((a) => a !== address));
export const setVisitors = (visitors) => save(() => ({ visitors }));

/** Everyone in the teams with these ids, once each. Without ids, everyone in every team. */
export const recipients = (teams, ids) => people(ids ? teams.filter((team) => ids.includes(team.id)) : teams);

// ---- Sending ----

const PLATFORM = { android: 'Android', ios: 'iPhone and iPad' };

/** The message for a new build. */
export function linkMessage(build, link) {
  const title = `${build.name} ${version(build)}`.replace(/\s+/g, ' ');
  const ends = new Date(linkEnds(build, config.keepDays)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const facts = `For ${PLATFORM[build.platform]}, ${size(build.size)}. The link works until ${ends}.`;
  const locked = build.password_hash && 'This build is locked. Ask the person who shared it for the password.';
  return {
    subject: `${title} is ready to install`,
    text: [`${title} is ready to install.`, `Open this link on your phone:\n${link}`, facts, locked, build.notes && `Release notes:\n${build.notes}`, 'Sent by BeansShare'].filter(Boolean).join('\n\n'),
    html: String(html`<div style="max-width:520px;margin:0 auto;padding:24px;font:16px/1.6 Arial,sans-serif;color:#475569">
<h1 style="margin:0 0 8px;font-size:22px;line-height:1.3;color:#111827">${title} is ready to install</h1>
<p style="margin:0 0 20px">${facts}</p>
<p style="margin:0 0 20px"><a href="${link}" style="display:inline-block;padding:13px 24px;font-weight:bold;color:#ffffff;background:#2563eb;border-radius:10px;text-decoration:none">Open install page</a></p>
<p style="margin:0 0 20px;font-size:14px">Or open this link on your phone:<br><a href="${link}" style="color:#2563eb">${link}</a></p>
${locked && html`<p style="margin:0 0 20px">${locked}</p>`}
${build.notes && html`<h2 style="margin:0 0 4px;font-size:16px;color:#111827">Release notes</h2><p style="margin:0 0 20px;white-space:pre-wrap">${build.notes}</p>`}
<p style="margin:0;padding-top:16px;font-size:13px;border-top:1px solid #e2e8f0">Sent by BeansShare</p>
</div>`),
  };
}

export const testMessage = {
  subject: 'BeansShare test email',
  text: 'Email is working. New links will be sent to this address.\n\nSent by BeansShare',
};

/** Sends `message` to each address separately, so nobody sees the others. Returns how many were accepted. */
export async function send(addresses, message) {
  const { host, port, user, password, from } = config.mail;
  const local = host === '127.0.0.1' || host === 'localhost';
  const transport = nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: port !== 465 && !local, // never send the password unencrypted
    auth: { user, pass: password },
    pool: true, maxConnections: 3,
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  try {
    const results = await Promise.allSettled(addresses.map((to) => transport.sendMail({ ...message, from: { name: 'BeansShare', address: from }, to })));
    const failed = results.filter((r) => r.status === 'rejected');
    for (const { reason } of failed) console.error('Email not sent:', reason.code, reason.responseCode ?? ''); // without the address
    if (failed.length === results.length && failed[0]) throw failed[0].reason;
    return results.length - failed.length;
  } finally {
    transport.close();
  }
}

/** Says what went wrong in words the admin can act on. */
export const sendProblem = (err) =>
  err.code === 'EAUTH' ? 'The mail server refused SMTP_USER or SMTP_PASSWORD. With Gmail, use an app password instead of your normal one.'
    : err.code === 'EENVELOPE' ? 'The mail server refused the sender or this address.'
      : 'The mail server couldn’t be reached. Check SMTP_HOST and SMTP_PORT.';

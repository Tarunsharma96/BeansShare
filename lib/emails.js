import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import QRCode from 'qrcode';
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

// ---- Visitors' emails ----
// Anyone can upload and email a link, so there are limits on how much, to whom and what it can say.

const VISITOR_KEY = 'settings/visitor-emails.json';
export const MAX_TESTERS = 10; // in one email
const MAX_NOTE = 500;
const DAILY_VISITOR = 30; // people one visitor can email in a day
const DAILY_TOTAL = 100; // and all visitors together, well inside what Gmail allows

const hasLink = (text) => /:\/\/|www\.|[\w-]\.(com|net|org|io|co|app|dev|me|info|biz|xyz|link|site|online|shop|top|club|ru|cn|in|uk)\b/i.test(text);

/** Checks what a visitor typed. Throws a BuildError if something in it needs fixing. */
export function readTesters({ emails, message } = {}) {
  const typed = Array.isArray(emails) ? emails.filter((address) => typeof address === 'string') : [];
  const addresses = [...new Set(typed.map((address) => address.trim().toLowerCase()).filter(Boolean))];
  if (!addresses.length) throw new BuildError('Enter at least one email address.');
  if (addresses.length > MAX_TESTERS) throw new BuildError(`You can email up to ${MAX_TESTERS} people at a time.`);
  const wrong = addresses.find((address) => !isEmail(address) || /[,;:\\()[\]]/.test(address));
  if (wrong) throw new BuildError(`“${wrong.slice(0, 80)}” isn’t a complete email address.`);
  const note = typeof message === 'string' ? message.trim() : '';
  if (note.length > MAX_NOTE) throw new BuildError(`Use a message of up to ${MAX_NOTE} characters.`);
  if (hasLink(note)) throw new BuildError('Remove the web address from your message. The email already has the link to your app.');
  return { addresses, note };
}

/** Counts `count` emails towards today's limits, before they're sent. */
export async function reserveVisitorEmails(visitor, count) {
  const day = new Date().toISOString().slice(0, 10);
  for (let attempt = 0; attempt < 5; attempt++) {
    const object = await store.get(VISITOR_KEY);
    const saved = object && JSON.parse(object.body.toString('utf8'));
    const { total, visitors } = saved?.day === day ? saved : { total: 0, visitors: {} };
    const mine = (visitors[visitor] ?? 0) + count;
    if (mine > DAILY_VISITOR) throw new BuildError(`You can email up to ${DAILY_VISITOR} people a day. Share the link instead, or try again tomorrow.`);
    if (total + count > DAILY_TOTAL) throw new BuildError('This site has sent all the emails it can today. Share the link instead, or try again tomorrow.');
    const next = { day, total: total + count, visitors: { ...visitors, [visitor]: mine } };
    if (await store.put(VISITOR_KEY, Buffer.from(JSON.stringify(next)), { ifMatch: object?.etag })) return;
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 100));
  }
  throw new BuildError('Too many emails are being sent right now. Try again in a moment.');
}

/** The message a visitor sends. Release notes stay on the install page, since they may hold links. */
export function visitorMessage(build, link, note) {
  const name = hasLink(build.name) ? 'An app' : build.name.slice(0, 80);
  return linkMessage({ ...build, name, notes: '' }, link, {
    note,
    // Not the subject of the teams' email: mail apps would fold the two together and hide the note.
    subject: (title) => `You’re invited to test ${title}`,
    footer: 'If you weren’t expecting this email, you can ignore it.',
  });
}

// ---- Sending ----

const PLATFORM = { android: 'Android', ios: 'iPhone and iPad' };

/** The message for a new build. The QR code is for testers who read it on a computer. */
export async function linkMessage(build, link, { subject, note, footer } = {}) {
  const oneLine = (text) => text.replace(/\s+/g, ' ').trim();
  const name = oneLine(build.name);
  const title = oneLine(`${name} ${version(build)}`);
  const site = new URL(link).origin;
  const ends = new Date(linkEnds(build, config.keepDays)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const intro = 'Someone has shared a build with you to install and test on your phone.';
  const facts = `Version ${version(build)} for ${PLATFORM[build.platform]}, ${size(build.size)}. The link works until ${ends}.`;
  const locked = build.password_hash && 'This build is locked. Ask the person who shared it for the password.';
  const about = 'This link was created with BeansShare, a simple way to share Android and iOS builds for testing.';
  return {
    subject: subject?.(title) ?? `${title} is ready to install`,
    // Attached to the message, because mail apps block drawings (SVG) and pictures written into the HTML.
    attachments: [{ filename: 'qr-code.png', content: await QRCode.toBuffer(link, { margin: 2, width: 520 }), cid: 'qr@beansshare', contentDisposition: 'inline' }],
    text: [`BeansShare – ${name}`, intro, `Open this link on your phone to install ${name}:\n${link}`, facts, locked, note && `Sender’s message:\n${note}`, build.notes && `Release notes:\n${build.notes}`, `${about} ${site}`, footer].filter(Boolean).join('\n\n'),
    html: String(html`<div style="max-width:560px;margin:0 auto;padding:32px 24px;font:16px/1.6 Arial,sans-serif;color:#374151">
<h1 style="margin:0 0 32px;font-size:28px;line-height:1.3;text-align:center;color:#111827">BeansShare – ${name}</h1>
<p style="margin:0 0 24px">${intro}</p>
<p style="margin:0 0 12px">Open this link on your phone to install <strong style="color:#111827">${name}</strong></p>
<p style="margin:0 0 12px;font-size:18px;word-break:break-all"><a href="${link}" style="color:#2563eb">${link}</a></p>
<p style="margin:0 0 24px;font-size:14px;color:#64748b">${facts}</p>
${locked && html`<p style="margin:0 0 24px">${locked}</p>`}
<p style="margin:0 0 28px;text-align:center"><img src="cid:qr@beansshare" width="260" height="260" alt="QR code for the install page"></p>
${note && html`<p style="margin:0 0 24px;white-space:pre-wrap"><strong style="color:#111827">Sender’s message:</strong> ${note}</p>`}
${build.notes && html`<p style="margin:0 0 24px;white-space:pre-wrap"><strong style="color:#111827">Release notes:</strong> ${build.notes}</p>`}
<p style="margin:0;font-size:13px;color:#64748b">${about} <a href="${site}" style="color:#64748b">${new URL(link).host}</a></p>
${footer && html`<p style="margin:8px 0 0;font-size:13px;color:#64748b">${footer}</p>`}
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

import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import express from 'express';
import * as plist from 'plist';
import QRCode from 'qrcode';
import * as access from './lib/access.js';
import { MAX_ACCOUNT_PASSWORD, adminLoginPage, deadLinkPage, forgotPage, loginPage, passwordPage, passwordProblem } from './lib/account-pages.js';
import * as auth from './lib/auth.js';
import * as builds from './lib/builds.js';
import { config, lanAddress } from './lib/config.js';
import { readLabels } from './lib/labels.js';
import { html } from './lib/html.js';
import { BuildError } from './lib/parse.js';
import { readTickets } from './lib/tickets.js';
import * as emails from './lib/emails.js';
import { SignInError, finishSignIn, startSignIn } from './lib/google.js';
import { installGuide, testPage, uploadPage } from './lib/guides.js';
import { homePage } from './lib/home.js';
import { installPage } from './lib/install.js';
import { INFO_PAGES, infoPage } from './lib/info.js';
import { MAX_PASSWORD } from './lib/link-fields.js';
import { peoplePage, permissionsPage } from './lib/people-page.js';
import { profilePage } from './lib/profile-page.js';
import { findUploaders } from './lib/uploaders.js';
import { teamsPage } from './lib/teams-page.js';
import { noticeList, noticeOf, noticeTime, sharedNoticeOf } from './lib/notices.js';
import { LIMITED, ROLES, changesBuilds, getsNotices, hasBell, opensTeams, seesTeams, startOf } from './lib/roles.js';
import * as views from './lib/views.js';
import { DEVICE_HINTS, deviceOf, installer, placeOf } from './lib/visits.js';

const DAY = 24 * 60 * 60 * 1000;
const EXTENSION = { android: 'apk', ios: 'ipa' };

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': `default-src 'self'; connect-src 'self' ${builds.store.origin ?? ''}; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  });
  const site = req.get('sec-fetch-site');
  if (req.method !== 'GET' && req.method !== 'HEAD' && site && site !== 'same-origin' && site !== 'none') {
    return res.status(403).send(views.messagePage('Request blocked', 'That request came from another website.'));
  }
  next();
});
app.use(express.static(path.join(import.meta.dirname, 'public'))); // on Vercel, its CDN serves these
app.use((req, res, next) => {
  if (!config.missing.length) return next();
  const text = `Add these settings in Vercel under Environment Variables, then redeploy: ${config.missing.join(', ')}.`;
  res.status(503).send(views.messagePage('Setup isn’t finished', text));
});

const form = express.urlencoded({ extended: false, limit: '50kb' });

/** The address other people should use to reach this server. */
function baseUrl(req) {
  if (config.publicUrl) return config.publicUrl;
  const host = req.get('host') ?? '';
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const lan = local && lanAddress();
  return lan ? `http://${lan}:${config.port}` : `${req.protocol}://${host}`;
}

/** Lets through only people who pass `test`. Someone who isn't signed in is asked to sign in first. */
const only = (test) => async (req, res, next) => {
  const who = await access.whoIs(req);
  if (!who.role) return res.redirect('/login');
  if (test(who)) return next();
  if (req.accepts(['html', 'json']) === 'json') return res.status(403).json({ error: 'Your role doesn’t allow this.' });
  res.status(403).send(views.messagePage('You don’t have access to this', html`Your role doesn’t include it. If you need it, ask your admin. <a href="/admin">Back to your builds</a>`));
};
const requires = (permission) => only((who) => who.can(permission));
const requireAdmin = only((who) => who.role === 'admin');

// ---- Public pages ----

/** What the public pages need to know about this visitor and this site. */
const siteOptions = (req, who) => ({
  who,
  admin: who.can('upload'), // gets the upload form with every option
  base: baseUrl(req),
  maxBytes: who.can('upload') ? config.maxUploadBytes : config.visitorUploadBytes,
  linkDays: who.can('upload') ? config.keepDays : config.visitorLinkDays,
  keepDays: config.keepDays,
  contactEmail: config.contactEmail,
  r2: Boolean(config.r2),
  canEmail: Boolean(config.mail),
  hosted: config.hosted,
});

/** The teams to offer when uploading: they're emailed the link, and find the build in their list. */
const teamChoices = async (who) =>
  who.can('upload') && who.can('send') ? (await emails.readTeams()).teams.filter((team) => team.addresses.length) : [];

app.get('/', async (req, res) => {
  const who = await access.whoIs(req);
  if (who.role) return res.redirect(startOf(who).path);
  res.send(homePage(siteOptions(req, who)));
});
for (const name of INFO_PAGES) app.get(`/${name}`, async (req, res) => res.send(infoPage(name, siteOptions(req, await access.whoIs(req)))));

const qrCode = (url) => QRCode.toString(url, { type: 'svg', margin: 2 });
app.get('/qr.svg', async (req, res) => res.type('svg').send(await qrCode(baseUrl(req))));

// ---- Signing in ----

const TOO_MANY = 'Too many tries. Wait 15 minutes and try again.';
const TURNED_OFF = 'Your access has been turned off. Ask your admin to turn it on again.';

app.get('/admin/login', (req, res) => res.redirect('/admin'));

app.post('/admin/login', form, (req, res) => {
  const key = `admin|${req.ip}`;
  if (auth.isBlocked(key)) return res.status(429).send(adminLoginPage({ error: TOO_MANY }));
  if (!auth.checkAdminPassword(req.body?.password)) {
    auth.recordFailure(key);
    return res.status(401).send(adminLoginPage({ error: 'That password isn’t right.' }));
  }
  auth.signIn(req, res);
  res.redirect('/admin');
});

app.get('/login', async (req, res) => ((await access.whoIs(req)).role ? res.redirect('/admin') : res.send(loginPage())));

app.post('/login', form, async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase().slice(0, 254);
  // Guesses are counted for the visitor, and for the account in case they come from many places.
  const keys = [`login|${req.ip}`, `login|${email}`];
  if (keys.some(auth.isBlocked)) return res.status(429).send(loginPage({ email, error: TOO_MANY }));
  const person = await access.checkLogin(email, String(req.body?.password ?? '').slice(0, MAX_ACCOUNT_PASSWORD));
  if (!person) {
    keys.forEach(auth.recordFailure);
    return res.status(401).send(loginPage({ email, error: 'That email or password isn’t right.' }));
  }
  if (person.blocked) return res.status(403).send(loginPage({ email, error: TURNED_OFF }));
  auth.signInPerson(req, res, person);
  res.redirect('/admin');
});

// ---- Choosing a password ----

/** Where emailed password links lead. It never comes from the request: someone could ask for a link to their own site. */
const passwordUrl = (token) => `${config.publicUrl || `http://${lanAddress() ?? 'localhost'}:${config.port}`}/password/${token}`;

const mailPasswordLink = ({ person, token, invited }) =>
  emails.send([person.email], emails.passwordMessage({ name: person.name, role: ROLES[person.role], link: passwordUrl(token), invited }));

app.use('/password', (req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); // the link is as good as a password
  next();
});

app.get('/password', (req, res) => res.send(forgotPage({ canMail: config.mail })));

app.post('/password', form, async (req, res) => {
  const key = `forgot|${req.ip}`;
  if (!config.mail) return res.redirect('/password');
  if (auth.isBlocked(key)) return res.status(429).send(forgotPage({ canMail: true, error: TOO_MANY }));
  auth.recordFailure(key);
  const answer = async () => {
    const found = await access.forgottenLink(req.body?.email);
    if (found) await mailPasswordLink(found);
  };
  // Takes about as long either way, so the time doesn't tell who has an account.
  await Promise.all([answer().catch((err) => console.error('Password link not emailed:', err.code ?? err.message)), new Promise((resolve) => setTimeout(resolve, config.hosted ? 3000 : 300))]);
  res.send(forgotPage({ sent: true }));
});

app.get('/password/:token', async (req, res) => {
  const person = await access.personOfLink(req.params.token);
  if (!person) return res.status(404).send(deadLinkPage());
  const who = await access.whoIs(req);
  res.send(passwordPage(person, { token: req.params.token, other: who.owner && !who.email ? 'the admin' : who.email !== person.email && who.name }));
});

app.post('/password/:token', form, async (req, res) => {
  const { token } = req.params;
  const person = await access.personOfLink(token);
  if (!person) return res.status(404).send(deadLinkPage());
  const password = String(req.body?.password ?? '');
  const error = passwordProblem(password, req.body?.again, person.email);
  if (error) return res.status(422).send(passwordPage(person, { token, error }));
  const saved = await access.choosePassword(person, password);
  if (!saved) return res.status(404).send(deadLinkPage());
  auth.signInPerson(req, res, saved);
  res.redirect('/admin');
});

// ---- Someone's own profile ----

// The shared admin password belongs to nobody, so it has no profile.
app.use('/admin/profile', only((who) => who.email), async (req, res, next) => {
  req.person = await access.getPerson((await access.whoIs(req)).email);
  res.set('Cache-Control', 'no-store');
  next();
});

const showProfile = async (req, res, options) => res.send(profilePage(req.person, { who: await access.whoIs(req), ...options }));

app.get('/admin/profile', (req, res) => showProfile(req, res, { saved: req.query.saved }));

app.post('/admin/profile/name', form, async (req, res) => {
  try {
    await access.rename(req.person.email, req.body ?? {});
  } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    return showProfile(req, res.status(422), { names: ['', req.body?.last_name], nameError: err.message });
  }
  res.redirect('/admin/profile?saved=name');
});

app.post('/admin/profile/password', form, async (req, res) => {
  const { person } = req;
  const refuse = (status, passwordError) => showProfile(req, res.status(status), { passwordError });
  if (!person.password_hash) return res.redirect('/admin/profile');
  // Asked for again, so that someone who finds the browser open can't take over the account.
  const key = `profile|${person.email}`;
  if (auth.isBlocked(key)) return refuse(429, TOO_MANY);
  if (!auth.checkPassword(String(req.body?.current ?? '').slice(0, MAX_ACCOUNT_PASSWORD), person.password_hash)) {
    auth.recordFailure(key);
    return refuse(422, 'Your current password isn’t right.');
  }
  const password = String(req.body?.password ?? '');
  const error = passwordProblem(password, req.body?.again, person.email);
  if (error) return refuse(422, error);
  const saved = await access.choosePassword(person, password);
  if (!saved) return refuse(409, 'Your account changed in the meantime. Try again.');
  auth.signInPerson(req, res, saved);
  res.redirect('/admin/profile?saved=password');
});

// ---- Signing in with Google ----

/** Where Google sends people back to. It has to be listed in the Google project, letter for letter. */
const callbackUrl = (req) => `${config.publicUrl || `${req.protocol}://${req.get('host')}`}/auth/google/callback`;

app.get('/auth/google', (req, res) => {
  if (!config.google) return res.redirect('/login');
  const { url, memory } = startSignIn(callbackUrl(req));
  auth.rememberSignIn(req, res, memory);
  res.set('Cache-Control', 'no-store').redirect(url);
});

app.get('/auth/google/callback', async (req, res) => {
  if (!config.google) return res.redirect('/login');
  res.set('Cache-Control', 'no-store');
  try {
    const person = await access.rememberPerson(await finishSignIn(req.query, auth.recallSignIn(req, res), callbackUrl(req)));
    if (person.blocked) throw new SignInError(TURNED_OFF);
    auth.signInPerson(req, res, person);
    res.redirect('/admin');
  } catch (err) {
    if (!(err instanceof SignInError)) throw err;
    res.status(403).send(loginPage({ error: err.message }));
  }
});

app.post('/logout', (req, res) => {
  auth.signOut(res);
  res.redirect('/');
});

// These pages used to be elsewhere.
app.get('/builds', (req, res) => res.redirect('/admin'));
app.get('/builds/:id', (req, res) => res.redirect(`/admin/${encodeURIComponent(req.params.id)}`));

// ---- Managing builds ----

app.get('/admin', async (req, res) => {
  const who = await access.whoIs(req);
  if (!who.role) return res.send(adminLoginPage());
  const [every, pending, teams, visits] = await Promise.all([builds.listBuilds(), builds.pendingBytes(), teamChoices(who), who.can('stats') ? builds.listAllVisits() : []]);
  const list = who.can('all') ? every : (await access.visibleTo(who, every)).filter((build) => who.can('expiry') || views.timeLeft(build, config.keepDays));
  const apps = who.can('versions') ? await builds.listApps(list) : [];
  const history = (build) => {
    const app = builds.appOf(build, apps);
    return app && { id: app.id, count: list.filter((other) => builds.sameVersion(other, build)).length };
  };
  res.send(views.dashboardPage(list, { who, teams, history, visits, uploaderOf: await findUploaders(list, who), maxBytes: config.maxUploadBytes, keepDays: config.keepDays, base: baseUrl(req), deleted: Number(req.query.deleted) || 0, pending, maxStorage: config.maxStorageBytes, bucket: who.role === 'admin' && config.r2 && config.r2.bucket }));
});

app.get('/admin/upload', only(() => true), async (req, res) => {
  const who = await access.whoIs(req);
  if (!who.can('upload')) return res.redirect(startOf(who).path);
  res.send(uploadPage({ ...siteOptions(req, who), teams: await teamChoices(who) }));
});

app.get(['/admin/how-to-test', '/admin/how-to-install'], only(() => true), async (req, res) => {
  const who = await access.whoIs(req);
  if (!who.can('upload') && req.path !== startOf(who).path) return res.redirect(startOf(who).path);
  const working = (await builds.listBuilds()).filter((build) => views.timeLeft(build, config.keepDays));
  const [newest] = (await access.visibleTo(who, working)).sort((a, b) => b.created_at - a.created_at);
  res.send((req.path === '/admin/how-to-install' ? installGuide : testPage)({ ...siteOptions(req, who), newest }));
});

app.use('/admin/notifications', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!hasBell(await access.whoIs(req))) return res.status(401).end();
  next();
});
const unreadShared = (who) => (who.email ? builds.unreadShared(access.codeOf(who.email)) : []);

app.get('/admin/notifications', async (req, res) => {
  const who = await access.whoIs(req);
  const [guests, told] = await Promise.all([getsNotices(who) ? builds.listUnread() : [], unreadShared(who)]);
  // A build may have been deleted since, or no longer be shared with them.
  const found = await Promise.all(told.map(({ id }) => builds.getBuild(id)));
  const open = await access.visibleTo(who, found.filter(Boolean));
  const shared = told.filter(({ id }) => open.some((build) => build.id === id));
  if (shared.length < told.length && !who.preview) {
    await builds.dropShared(access.codeOf(who.email), told.filter((notice) => !shared.includes(notice)).map(({ id }) => id));
  }
  const notices = [...shared, ...guests.filter(({ id }) => !shared.some((notice) => notice.id === id))].sort((a, b) => noticeTime(b) - noticeTime(a));
  const names = new Map(await Promise.all([...new Set(shared.map((notice) => notice.shared_by).filter(Boolean))].map(async (email) => [email, (await access.getPerson(email))?.name ?? email.split('@')[0]])));
  res.send(noticeList(notices, (email) => names.get(email) ?? 'An admin'));
});
app.get('/admin/notifications/count', async (req, res) => {
  const who = await access.whoIs(req);
  const [guests, shared] = await Promise.all([getsNotices(who) ? builds.unreadIds() : [], unreadShared(who)]);
  res.json({ unread: new Set([...guests, ...shared.map(({ id }) => id)]).size });
});

/** Puts a build in the bell of everyone in these teams who has an account, except whoever shared or uploaded it. */
async function tellTeams(build, ids, who) {
  if (!ids.length) return;
  const teams = (await emails.readTeams()).teams.filter((team) => ids.includes(team.id));
  const addresses = emails.recipients(teams).filter((address) => address !== who.email && address !== build.uploaded_by);
  const people = (await Promise.all(addresses.map(access.getPerson))).filter((person) => person && !person.blocked);
  await Promise.all(people.map(({ email }) =>
    builds.tellPerson(access.codeOf(email), sharedNoticeOf(build, { by: who.email, teams: teams.filter((team) => team.addresses.includes(email)).map((team) => team.name) }))));
}
const notTold = (err) => console.error('Teams not notified:', err); // the build itself is fine

/** Opening a build marks it as read, for this person only. */
const markShared = async (who, build) => {
  if (who.email && !who.preview) await builds.markSharedRead(access.codeOf(who.email), build.id).catch((err) => console.error(err));
};

// `only` comes from a row's own button, which ignores the ticked boxes. With `expired`, builds whose link was
// turned back on since the page loaded are left alone.
app.post('/admin/delete', requires('delete'), form, async (req, res) => {
  const { only, id, app, expired } = req.body ?? {};
  let ids = [only ?? id ?? []].flat();
  if (expired) {
    const found = (await Promise.all(ids.map(builds.getBuild))).filter(Boolean);
    ids = found.filter((build) => !views.timeLeft(build, config.keepDays)).map((build) => build.id);
  }
  const who = await access.whoIs(req);
  if (!who.can('all')) {
    const found = (await Promise.all(ids.map(builds.getBuild))).filter(Boolean);
    ids = (await access.visibleTo(who, found)).map((build) => build.id);
  }
  const count = await builds.deleteBuilds(ids);
  res.redirect(`/admin${app ? `/apps/${encodeURIComponent(app)}` : ''}?deleted=${count}`);
});

app.get('/admin/apps/:id', requires('versions'), async (req, res) => {
  const who = await access.whoIs(req);
  const found = await builds.getApp(req.params.id);
  if (found && !who.can('all')) {
    found.builds = await access.visibleTo(who, found.builds);
    if (!found.builds.includes(found.latest)) found.latest = undefined;
  }
  if (!found || (!found.builds.length && !who.can('all'))) return res.status(404).send(views.messagePage('App not found', 'Check the address, or choose a build from the list.'));
  // Opened from a build in the list: only the uploads of its version.
  const same = found.builds.find((build) => build.id === req.query.same);
  if (same) found.builds = found.builds.filter((build) => builds.sameVersion(build, same));
  const base = baseUrl(req);
  res.send(views.appPage(found, { who, same, base, uploaderOf: await findUploaders(found.builds, who), keepDays: config.keepDays, deleted: Number(req.query.deleted) || 0, needsHttps: found.platform === 'ios' && !base.startsWith('https://') }));
});

// ---- People and permissions ----

app.get('/admin/people', requires('people'), async (req, res) => {
  const who = await access.whoIs(req);
  const [people, { teams }] = await Promise.all([access.listPeople(), seesTeams(who) ? emails.readTeams() : { teams: [] }]);
  res.send(peoplePage(people, { who, teams, canMail: Boolean(config.mail), google: config.google, callback: callbackUrl(req), hosted: config.hosted, domain: config.companyDomain }));
});

// The page's script changes a role, and expects no page back. The Block button is an ordinary form.
app.post('/admin/people', requires('people'), form, async (req, res) => {
  const { email, role, blocked } = req.body ?? {};
  await access.changePerson(String(email), { role, blocked: blocked === undefined ? undefined : blocked === '1' }, await access.whoIs(req));
  if (role !== undefined) return res.status(204).end();
  res.redirect('/admin/people');
});

/** Emails a link, or says why it has to be passed on by hand. */
async function tryToMail(found) {
  try {
    await mailPasswordLink(found);
    return { sent: true };
  } catch (err) {
    console.error('Password link not emailed:', err.code ?? err.message);
    return { problem: emails.sendProblem(err) };
  }
}

// These two answer the page's script. The link is in the answer only when it has to be copied.
app.post('/admin/people/add', requires('people'), form, async (req, res) => {
  const who = await access.whoIs(req);
  const { email } = await access.addPerson(req.body ?? {}, who);
  const found = await access.passwordLink(email, who, { copy: true });
  const { sent, problem } = req.body.how === 'send' && config.mail ? await tryToMail(found) : {};
  res.set('Cache-Control', 'no-store').json({ name: found.person.name, sent, problem, ...(!sent && { link: passwordUrl(found.token) }) });
});

app.post('/admin/people/link', requires('people'), form, async (req, res) => {
  const copy = req.body?.how !== 'send';
  if (!copy && !config.mail) throw new BuildError('This site can’t send emails yet. Copy the link instead.');
  const found = await access.passwordLink(String(req.body?.email), await access.whoIs(req), { copy });
  res.set('Cache-Control', 'no-store');
  if (copy) return res.json({ link: passwordUrl(found.token), invited: found.invited });
  const { problem } = await tryToMail(found);
  if (problem) throw new BuildError(problem);
  res.json({ sent: true });
});

app.post('/admin/people/remove', requires('people'), form, async (req, res) => {
  const { email } = await access.removePerson(String(req.body?.email), await access.whoIs(req));
  await builds.deleteInbox(access.codeOf(email));
  res.redirect('/admin/people');
});

app.get('/admin/permissions', requireAdmin, async (req, res) => res.send(permissionsPage(await access.readPermissions(), { who: await access.whoIs(req) })));

app.post('/admin/permissions', requireAdmin, form, async (req, res) => {
  const { role, permission, on } = req.body ?? {};
  await access.setPermission(role, permission, on === '1');
  res.status(204).end();
});

/** Shows the site as another role, or stops doing so. Only `owner` still says they're an admin while it lasts. */
app.post('/admin/preview', only((who) => who.owner), form, (req, res) => {
  const role = LIMITED.includes(req.body?.role) && req.body.role;
  auth.setPreview(req, res, role);
  res.redirect(role ? '/admin' : '/admin/permissions');
});

// ---- Teams ----

const sendTeamsPage = async (req, res, extra) => res.send(teamsPage(await emails.readTeams(), { who: await access.whoIs(req), mail: config.mail, hosted: config.hosted, maxPeople: emails.MAX_PEOPLE, ...extra }));

app.get('/admin/teams', only(opensTeams), (req, res) => sendTeamsPage(req, res, { done: req.query.done }));

app.post('/admin/teams', requires('editTeams'), form, async (req, res) => {
  try {
    const id = await emails.createTeam(req.body?.name);
    res.redirect(`/admin/teams?done=created#${id}`);
  } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    await sendTeamsPage(req, res.status(422), { error: err.message, typed: req.body?.name });
  }
});

app.post('/admin/teams/visitors', requires('settings'), form, async (req, res) => {
  await emails.setVisitors(Boolean(req.body?.visitors));
  res.redirect('/admin/teams?done=visitors');
});

app.post('/admin/teams/:team', requires('members'), form, async (req, res) => {
  const { team } = req.params;
  const typed = req.body?.emails;
  try {
    await emails.addAddresses(team, typed);
  } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    return sendTeamsPage(req, res.status(422), { error: err.message, typed: String(typed ?? '').trim().replace(/\s*\n\s*/g, ', '), at: team });
  }
  res.redirect(`/admin/teams?done=added#${encodeURIComponent(team)}`);
});

app.post('/admin/teams/:team/rename', requires('editTeams'), form, async (req, res) => {
  const { team } = req.params;
  const newName = req.body?.name;
  try {
    await emails.renameTeam(team, newName);
  } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    return sendTeamsPage(req, res.status(422), { nameError: err.message, newName, at: team });
  }
  res.redirect(`/admin/teams?done=renamed#${encodeURIComponent(team)}`);
});

app.post('/admin/teams/:team/delete', requires('editTeams'), async (req, res) => {
  await emails.deleteTeam(req.params.team);
  res.redirect('/admin/teams?done=deleted');
});

app.post('/admin/teams/:team/change', requires('members'), form, async (req, res) => {
  const { team } = req.params;
  const { address, action } = req.body ?? {};
  if (action === 'remove') {
    await emails.removeAddresses(team, address ?? []);
    return res.redirect(`/admin/teams?done=removed#${encodeURIComponent(team)}`);
  }
  if (action === 'edit') {
    try {
      await emails.editAddress(team, address, req.body.to);
    } catch (err) {
      if (!(err instanceof BuildError)) throw err;
      return sendTeamsPage(req, res.status(422), { editError: err.message, editing: address, newAddress: req.body.to, at: team });
    }
    return res.redirect(`/admin/teams?done=edited#${encodeURIComponent(team)}`);
  }
  const { teams } = await emails.readTeams();
  if (!config.mail || !emails.recipients(teams, [team]).includes(address)) return res.redirect('/admin/teams');
  try {
    await emails.send([address], emails.testMessage);
  } catch (err) {
    return sendTeamsPage(req, res.status(502), { error: emails.sendProblem(err), at: team });
  }
  res.redirect('/admin/teams?done=tested');
});

// ---- Uploading, open to everyone ----

// Files go from the browser straight to storage in parts, because Vercel refuses large
// request bodies: start here, PUT each part to the address given, then finish.
const json = express.json({ limit: '10kb' });

app.post('/api/uploads', json, async (req, res) => {
  const who = await access.whoIs(req);
  if (who.role && !who.can('upload')) throw new BuildError('Your role can’t upload builds. Ask your admin if you need to.');
  const visitor = who.role ? null : auth.visitorId(req); // visitors have a daily limit
  if (visitor && auth.isBlocked(`upload|${visitor}`)) throw new BuildError('Too many uploads failed. Wait 15 minutes and try again.');
  res.status(201).json(await builds.startUpload({ filename: req.body?.filename, size: req.body?.size, visitor }));
});

/** Reads the notes, expiry and password fields. `build` is the one being changed, if any, and `maxDays` the longest a visitor's link can last. */
function linkSettings(body, { build, maxDays } = {}) {
  const { notes, expires, expires_was: shown, password, remove_password: removePassword } = body ?? {};
  if (String(password ?? '').length > MAX_PASSWORD) throw new BuildError(`Use a password of up to ${MAX_PASSWORD} characters.`);
  let passwordHash = removePassword ? null : (build?.password_hash ?? null);
  if (password) passwordHash = auth.hashPassword(String(password));
  let expiresAt = null;
  if (expires === 'keep' || (build && shown !== undefined && expires === shown)) expiresAt = build?.expires_at ?? null;
  else if (Number(expires) > 0) expiresAt = Date.now() + Number(expires) * DAY;
  if (maxDays) expiresAt = Math.min(expiresAt ?? Infinity, Date.now() + maxDays * DAY);
  return { notes: String(notes ?? '').trim().slice(0, 5000), password_hash: passwordHash, expires_at: expiresAt };
}

/** The ids that belong to a team. Like emailLink, it takes every team if none were offered. */
const pickTeams = (teams, chosen) => teams.map((team) => team.id).filter((id) => !Array.isArray(chosen) || chosen.includes(id));

/** Sends a new link to the chosen teams. Returns how many people got it, or undefined if nobody should. */
async function emailLink(build, link, { admin, chosen }) {
  if (!config.mail) return undefined;
  try {
    const { teams, visitors } = await emails.readTeams();
    if (!admin && !visitors) return undefined;
    const addresses = emails.recipients(teams, admin && Array.isArray(chosen) ? chosen : null);
    if (!addresses.length) return undefined;
    return await emails.send(addresses, await emails.linkMessage(build, link));
  } catch (err) {
    console.error('Link not emailed:', err.code ?? err.message);
    return 0; // the link itself still works
  }
}

// The settings arrive with the last step, so a password protects the link from its first moment.
app.post('/api/uploads/:id/finish', express.json({ limit: '50kb' }), async (req, res) => {
  const { id } = req.params;
  const who = await access.whoIs(req);
  if (who.role && !who.can('upload')) throw new BuildError('Your role can’t upload builds. Ask your admin if you need to.');
  const admin = who.can('upload');
  let build;
  try {
    const { teams, visitors } = await emails.readTeams();
    build = await builds.finishUpload(id, {
      ...linkSettings(req.body, { maxDays: admin ? undefined : config.visitorLinkDays }),
      ...(admin && { ...readLabels(req.body), tickets: who.can('tickets') ? readTickets(req.body) : [], uploaded_by: who.email }),
      shared_teams: admin ? pickTeams(teams, who.can('send') ? req.body?.teams : []) : visitors ? teams.map((team) => team.id) : [],
    });
  } catch (err) {
    if (!admin) auth.recordFailure(`upload|${auth.visitorId(req)}`);
    throw err;
  }
  if (build.password_hash && !admin) auth.unlock(req, res, build); // they just chose the password
  if (!admin) {
    const from = { ...deviceOf(req.headers), ...(config.hosted && placeOf(req.headers)) };
    await builds.addNotice(noticeOf(build, from)).catch((err) => console.error('Admin not notified:', err)); // the link itself still works
  }
  const [emailed] = await Promise.all([
    emailLink(build, `${baseUrl(req)}/b/${id}`, { admin, chosen: admin && !who.can('send') ? [] : req.body?.teams }),
    admin && tellTeams(build, build.shared_teams, who).catch(notTold),
  ]);
  res.status(201).json({ ...(admin && { emailed }), id, url: admin ? `/admin/${id}` : `/b/${id}`, link: `${baseUrl(req)}/b/${id}`, ...(!admin && config.mail && { emailKey: auth.emailKey(id) }), ends: views.linkEnds(build, config.keepDays) });
});

/** Emails a build's link to testers, for the visitor who uploaded it. */
app.post('/api/builds/:id/email', json, async (req, res) => {
  const { id } = req.params;
  if (!config.mail) throw new BuildError('This site can’t send emails yet. Share the link instead.');
  if (!auth.canEmail(id, req.body?.key)) throw new BuildError('You can only email a link on the day you upload the build. Share the link instead.');
  const build = await builds.getBuild(id);
  if (!build || views.linkEnds(build, config.keepDays) < Date.now()) throw new BuildError('This link has stopped working. Upload the build again.');
  const { addresses, note } = emails.readTesters(req.body);
  await emails.reserveVisitorEmails(auth.visitorId(req), addresses.length);
  try {
    const sent = await emails.send(addresses, await emails.visitorMessage(build, `${baseUrl(req)}/b/${id}`, note));
    // Only those who can sign in: they find it in their list.
    const known = await Promise.all(addresses.map((address) => address.endsWith(`@${config.companyDomain}`) || access.hasAccount(address)));
    const colleagues = addresses.filter((address, i) => known[i]);
    if (colleagues.length) await builds.shareWith(id, colleagues.map(auth.addressCode)).catch((err) => console.error(err)); // it's sent either way
    res.json({ sent });
  } catch (err) {
    console.error('Testers not emailed:', err.code ?? err.message);
    throw new BuildError(err.code === 'EENVELOPE' ? 'The email was refused. Check the addresses and try again.' : 'The email couldn’t be sent. Share the link instead.');
  }
});

app.delete('/api/uploads/:id', async (req, res) => {
  await builds.cancelUpload(req.params.id);
  res.status(204).end();
});

// Without R2, this server is the storage and takes the parts itself.
if (!config.r2) {
  app.put('/api/uploads/parts/:upload/:part', async (req, res) => {
    const { upload, part } = req.params;
    if (!/^[\da-f-]{36}$/.test(upload) || !/^\d{1,5}$/.test(part) || !builds.store.hasUpload(upload)) return res.status(404).end();
    if (!(Number(req.get('content-length')) <= builds.PART_SIZE)) return res.status(413).end();
    await pipeline(req, fs.createWriteStream(builds.store.partPath(upload, part)));
    res.status(200).end();
  });
}

app.get('/api/cron/cleanup', async (req, res) => {
  if (!config.cronSecret || !auth.same(req.get('authorization') ?? '', `Bearer ${config.cronSecret}`)) return res.status(401).end();
  await builds.cleanUp();
  await builds.sweepNotices();
  res.json({ ok: true });
});

async function loadBuild(req, res, next) {
  req.build = await builds.getBuild(req.params.id);
  if (req.build) return next();
  noBuild(res);
}
function noBuild(res) {
  res.status(404).send(views.messagePage('Build not found', `The link may be mistyped, or the build may have been deleted. Builds are kept for ${config.keepDays} days.`));
}

/** Loads a build from someone's own list. For any other, they're told the same as if there were none. */
const loadOwn = [loadBuild, async (req, res, next) => ((await (await access.whoIs(req)).sees(req.build)) ? next() : noBuild(res))];
const signedIn = only(() => true);

app.get('/admin/:id', signedIn, loadOwn, async (req, res) => {
  const who = await access.whoIs(req);
  const base = baseUrl(req);
  const { id } = req.build;
  const [apps, feedback, visits, teams] = await Promise.all([
    who.can('versions') ? builds.listApps([req.build]) : [],
    who.can('feedback') ? builds.listFeedback(id) : [],
    who.can('stats') || who.can('activity') ? builds.listVisits(id) : [],
    who.can('send') ? emails.readTeams().then((saved) => saved.teams) : [],
    markShared(who, req.build),
    req.build.visitor && getsNotices(who) && !who.preview && builds.markRead(id).catch((err) => console.error(err)), // before the page asks how many are unread
  ]);
  res.send(
    views.managePage(req.build, {
      who,
      teams,
      app: builds.appOf(req.build, apps),
      link: `${base}/b/${req.build.id}`,
      keepDays: config.keepDays,
      saved: 'saved' in req.query,
      feedback,
      visits,
      hosted: config.hosted,
      needsHttps: req.build.platform === 'ios' && !base.startsWith('https://'),
    }),
  );
});

app.post('/admin/:id', only(changesBuilds), loadOwn, form, async (req, res) => {
  const who = await access.whoIs(req);
  const link = linkSettings(req.body, { build: req.build });
  const { teams } = await emails.readTeams();
  const sharing = who.can('send') && req.body?.sharing && pickTeams(teams, [req.body.teams ?? []].flat());
  await builds.saveSettings(req.build.id, {
    // Only what the form showed them, so the rest stays as it was.
    ...(who.can('notes') && { notes: link.notes }),
    ...(who.can('expiry') && { expires_at: link.expires_at }),
    ...(who.can('edit') && { password_hash: link.password_hash, ...readLabels(req.body) }),
    ...(who.can('edit') && who.can('tickets') && { tickets: readTickets(req.body) }),
    ...(sharing && { shared_teams: sharing }),
  });
  if (sharing) await tellTeams(req.build, sharing.filter((team) => !req.build.shared_teams?.includes(team)), who).catch(notTold);
  res.redirect(`/admin/${req.build.id}?saved`);
});

app.post('/admin/:id/delete', requires('delete'), loadOwn, async (req, res) => {
  await builds.deleteBuild(req.build.id);
  res.redirect('/admin?deleted=1');
});

// ---- An app's permanent link ----

/** Sends testers to the newest build's own page, which asks for its password if it has one. */
app.get('/a/:id', async (req, res) => {
  res.set('Cache-Control', 'no-store'); // the answer changes with every upload
  const found = await builds.getApp(req.params.id);
  if (!found) return res.status(404).send(views.messagePage('App not found', 'Check the link and try again.'));
  if (!found.latest) return res.status(404).send(views.messagePage('No version available', 'This link will work again when a new version is uploaded. Keep it for later.'));
  res.redirect(`/b/${found.latest.id}`);
});

app.get('/a/:id/qr.svg', async (req, res, next) => {
  if (!(await builds.getApp(req.params.id))) return next();
  res.type('svg').send(await qrCode(`${baseUrl(req)}/a/${req.params.id}`));
});

// ---- Shared links ----

/** `allows` lets some people past the expiry date and the password. Links that need neither aren't looked up. */
const requireAccess = (allows) => async (req, res, next) => {
  res.set('Cache-Control', 'private, no-cache');
  const { build } = req;
  const expired = build.expires_at && build.expires_at < Date.now();
  if ((!expired && auth.canOpen(req, build)) || (await allows(await access.whoIs(req), build))) return next();
  if (expired) return res.status(410).send(views.messagePage('This link has expired', 'Ask the person who sent it for a new one.'));
  res.status(401).send(views.unlockPage(build));
};
const shared = [loadBuild, requireAccess(access.manages)];
const listed = [loadBuild, requireAccess((who, build) => who.sees(build))]; // the icon and QR code are also in their list

async function sendInstallPage(req, res, extra) {
  const base = baseUrl(req);
  const who = await access.whoIs(req);
  const build = await builds.withDetails(req.build);
  const by = who.email ? `&by=${auth.installerToken(build, who.email)}` : '';
  const manifest = `${base}/b/${build.id}/manifest.plist?t=${auth.installToken(build)}${by}`;
  res.send(
    installPage(build, {
      installUrl: `itms-services://?action=download-manifest&url=${encodeURIComponent(manifest)}`,
      secure: base.startsWith('https://'),
      link: `${base}/b/${build.id}`,
      keepDays: config.keepDays,
      ...(who.role && { can: who.can }),
      ...extra,
    }),
  );
}

app.get('/b/:id', shared, async (req, res) => {
  const sent = 'thanks' in req.query;
  if (req.method === 'GET' && !sent && !(await access.whoIs(req)).owner) {
    await builds.countView(req.build.id).catch((err) => console.error(err)); // never block the page over the count
  }
  res.set('Accept-CH', DEVICE_HINTS);
  await markShared(await access.whoIs(req), req.build);
  await sendInstallPage(req, res, { sent });
});

app.post('/b/:id/feedback', shared, form, async (req, res) => {
  const values = req.body ?? {};
  const key = `feedback|${req.build.id}|${req.ip}`;
  if (auth.isBlocked(key)) {
    res.status(429);
    return sendInstallPage(req, res, { values, error: 'You’ve sent a lot of feedback. Wait 15 minutes and try again.' });
  }
  try {
    await builds.addFeedback(req.build.id, values);
  } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    res.status(422);
    return sendInstallPage(req, res, { values, error: err.message });
  }
  auth.recordFailure(key); // counts towards the limit
  res.redirect(`/b/${req.build.id}?thanks#feedback`);
});

app.post('/b/:id/unlock', loadBuild, form, (req, res) => {
  const { build } = req;
  if (build.password_hash) {
    const key = `${build.id}|${req.ip}`;
    if (auth.isBlocked(key)) return res.status(429).send(views.unlockPage(build, 'Too many tries. Wait 15 minutes and try again.'));
    if (!auth.checkPassword(req.body?.password ?? '', build.password_hash)) {
      auth.recordFailure(key);
      return res.status(401).send(views.unlockPage(build, 'That password isn’t right.'));
    }
    auth.unlock(req, res, build);
  }
  res.redirect(`/b/${build.id}`);
});

app.get('/b/:id/download', shared, async (req, res) => {
  const { build } = req;
  const extension = EXTENSION[build.platform];
  // Resumed downloads ask for later ranges; count only the start.
  if (req.method === 'GET' && /^(bytes=0-)?$/.test(req.get('range') ?? '')) {
    const visit = { ...deviceOf(req.headers, { code: req.query.device, os: req.query.os }), ...(config.hosted && placeOf(req.headers)), email: auth.installerOf(build, req.query.by) ?? (await access.whoIs(req)).email };
    const saved = await Promise.allSettled([builds.countDownload(build.id), builds.recordVisit(build, visit)]);
    for (const { reason } of saved) if (reason) console.error(reason); // never block an install over the count
  }
  const name = [build.name, build.version].filter(Boolean).join('-').replace(/[^\p{L}\p{N}._-]+/gu, '-');
  const type = builds.MIME[build.platform];
  res.attachment(`${name}.${extension}`);
  if (config.r2) {
    const disposition = res.get('Content-Disposition');
    res.removeHeader('Content-Disposition');
    return res.redirect(await builds.store.downloadUrl(builds.fileKey(build.id), { type, disposition }));
  }
  res.type(type); // attachment() guesses from the extension
  res.sendFile(builds.fileKey(build.id), { root: builds.store.root });
});

app.get('/b/:id/icon', listed, async (req, res, next) => {
  const file = req.build.has_icon && (await builds.getIcon(req.build.id));
  if (!file) return next();
  const type = { 0x89: 'png', 0xff: 'jpeg', 0x3c: 'svg+xml' }[file[0]] ?? 'webp';
  res.type(`image/${type}`).send(file);
});

app.get('/b/:id/qr.svg', listed, async (req, res) => {
  res.type('svg').send(await qrCode(`${baseUrl(req)}/b/${req.build.id}`));
});

app.get('/b/:id/manifest.plist', shared, (req, res, next) => {
  const { build } = req;
  if (build.platform !== 'ios') return next();
  // iOS says which device this is now, but may not when it fetches the build itself.
  const device = installer(req.get('user-agent'));
  const by = auth.installerOf(build, req.query.by) ? `&by=${req.query.by}` : '';
  const about = `${device ? `&device=${device.code}&os=${device.os}` : ''}${by}`;
  const url = `${baseUrl(req)}/b/${build.id}/download?t=${auth.installToken(build)}${about}`;
  res.type('text/xml').send(
    plist.build({
      items: [
        {
          assets: [{ kind: 'software-package', url }],
          metadata: {
            'bundle-identifier': build.bundle_id ?? '',
            'bundle-version': build.version ?? '1.0',
            kind: 'software',
            title: build.name,
          },
        },
      ],
    }),
  );
});

app.use((req, res) => res.status(404).send(views.messagePage('Page not found', 'Check the link and try again.')));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof BuildError) return res.status(422).json({ error: err.message });
  const status = err.status ?? 500;
  if (status >= 500 && err.code !== 'ECONNRESET') console.error(err); // a cancelled upload isn't a fault
  if (req.path.startsWith('/api/')) return res.status(status).json({ error: 'Something went wrong on the server. Try again.' });
  res.status(status).send(views.messagePage('Something went wrong', 'Try again in a moment.'));
});

// Vercel runs the exported app itself.
if (!config.hosted) {
  const server = app.listen(config.port, (err) => {
    if (err) throw err;
    console.log(`BeansShare is running at http://localhost:${config.port}`);
    if (config.publicUrl) console.log(`Share links use ${config.publicUrl}`);
    if (config.r2) console.log(`Builds are stored in the R2 bucket "${config.r2.bucket}"`);
  });
  server.requestTimeout = 0; // Node's 5-minute default would cut off slow uploads.
  setInterval(() => builds.cleanUp().then(builds.sweepNotices).catch(console.error), 60 * 60 * 1000).unref();
}

export default app;

import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import express from 'express';
import * as plist from 'plist';
import QRCode from 'qrcode';
import * as auth from './lib/auth.js';
import * as builds from './lib/builds.js';
import { config, lanAddress } from './lib/config.js';
import { readLabels } from './lib/labels.js';
import { BuildError } from './lib/parse.js';
import { readTickets } from './lib/tickets.js';
import * as emails from './lib/emails.js';
import { homePage } from './lib/home.js';
import { installPage } from './lib/install.js';
import { INFO_PAGES, infoPage } from './lib/info.js';
import { MAX_PASSWORD } from './lib/link-fields.js';
import { teamsPage } from './lib/teams-page.js';
import { noticeList, noticeOf } from './lib/notices.js';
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

function requireAdmin(req, res, next) {
  if (auth.isAdmin(req)) return next();
  res.redirect('/admin');
}

// ---- Public pages ----

/** What the public pages need to know about this visitor and this site. */
const siteOptions = (req) => ({
  admin: auth.isAdmin(req),
  base: baseUrl(req),
  maxBytes: auth.isAdmin(req) ? config.maxUploadBytes : config.visitorUploadBytes,
  linkDays: auth.isAdmin(req) ? config.keepDays : config.visitorLinkDays,
  keepDays: config.keepDays,
  contactEmail: config.contactEmail,
  r2: Boolean(config.r2),
  canEmail: Boolean(config.mail),
  hosted: config.hosted,
});

/** The teams to offer when uploading. Only the admin can choose, once there is an account to send from. */
const teamChoices = async (req) =>
  config.mail && auth.isAdmin(req) ? (await emails.readTeams()).teams.filter((team) => team.addresses.length) : [];

app.get('/', async (req, res) => res.send(homePage({ ...siteOptions(req), teams: await teamChoices(req) })));
for (const name of INFO_PAGES) app.get(`/${name}`, (req, res) => res.send(infoPage(name, siteOptions(req))));

const qrCode = (url) => QRCode.toString(url, { type: 'svg', margin: 2 });
app.get('/qr.svg', async (req, res) => res.type('svg').send(await qrCode(baseUrl(req))));

// ---- Signing in ----

app.post('/admin/login', form, (req, res) => {
  const key = `admin|${req.ip}`;
  if (auth.isBlocked(key)) return res.status(429).send(views.loginPage('Too many tries. Wait 15 minutes and try again.'));
  if (!auth.checkAdminPassword(req.body?.password)) {
    auth.recordFailure(key);
    return res.status(401).send(views.loginPage('That password isn’t right.'));
  }
  auth.signIn(req, res);
  res.redirect('/admin');
});

app.post('/logout', (req, res) => {
  auth.signOut(res);
  res.redirect('/');
});

// These pages used to be elsewhere.
app.get(['/login', '/builds'], (req, res) => res.redirect('/admin'));
app.get('/builds/:id', (req, res) => res.redirect(`/admin/${encodeURIComponent(req.params.id)}`));

// ---- Managing builds ----

app.get('/admin', async (req, res) => {
  if (!auth.isAdmin(req)) return res.send(views.loginPage());
  const [list, pending, teams, visits] = await Promise.all([builds.listBuilds(), builds.pendingBytes(), teamChoices(req), builds.listAllVisits()]);
  const apps = await builds.listApps(list);
  const history = (build) => {
    const app = builds.appOf(build, apps);
    return app && { id: app.id, count: list.filter((other) => builds.appOf(other, apps) === app).length };
  };
  res.send(views.dashboardPage(list, { teams, history, visits, maxBytes: config.maxUploadBytes, keepDays: config.keepDays, base: baseUrl(req), deleted: Number(req.query.deleted) || 0, pending, maxStorage: config.maxStorageBytes, bucket: config.r2 && config.r2.bucket }));
});

app.use('/admin/notifications', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!auth.isAdmin(req)) return res.status(401).end();
  next();
});
app.get('/admin/notifications', async (req, res) => res.send(noticeList(await builds.listUnread())));
app.get('/admin/notifications/count', async (req, res) => res.json({ unread: await builds.countUnread() }));

// `only` comes from a row's own button, which ignores the ticked boxes. With `expired`, builds whose link was
// turned back on since the page loaded are left alone.
app.post('/admin/delete', requireAdmin, form, async (req, res) => {
  const { only, id, app, expired } = req.body ?? {};
  let ids = [only ?? id ?? []].flat();
  if (expired) {
    const found = (await Promise.all(ids.map(builds.getBuild))).filter(Boolean);
    ids = found.filter((build) => !views.timeLeft(build, config.keepDays)).map((build) => build.id);
  }
  const count = await builds.deleteBuilds(ids);
  res.redirect(`/admin${app ? `/apps/${encodeURIComponent(app)}` : ''}?deleted=${count}`);
});

app.get('/admin/apps/:id', requireAdmin, async (req, res) => {
  const found = await builds.getApp(req.params.id);
  if (!found) return res.status(404).send(views.messagePage('App not found', 'Check the address, or choose a build from the list.'));
  const base = baseUrl(req);
  res.send(views.appPage(found, { base, keepDays: config.keepDays, deleted: Number(req.query.deleted) || 0, needsHttps: found.platform === 'ios' && !base.startsWith('https://') }));
});

const sendTeamsPage = async (res, extra) => res.send(teamsPage(await emails.readTeams(), { mail: config.mail, hosted: config.hosted, maxPeople: emails.MAX_PEOPLE, ...extra }));

app.get('/admin/teams', requireAdmin, (req, res) => sendTeamsPage(res, { done: req.query.done }));

app.post('/admin/teams', requireAdmin, form, async (req, res) => {
  try {
    const id = await emails.createTeam(req.body?.name);
    res.redirect(`/admin/teams?done=created#${id}`);
  } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    await sendTeamsPage(res.status(422), { error: err.message, typed: req.body?.name });
  }
});

app.post('/admin/teams/visitors', requireAdmin, form, async (req, res) => {
  await emails.setVisitors(Boolean(req.body?.visitors));
  res.redirect('/admin/teams?done=visitors');
});

app.post('/admin/teams/:team', requireAdmin, form, async (req, res) => {
  const { team } = req.params;
  const typed = req.body?.emails;
  try {
    await emails.addAddresses(team, typed);
  } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    return sendTeamsPage(res.status(422), { error: err.message, typed: String(typed ?? '').trim().replace(/\s*\n\s*/g, ', '), at: team });
  }
  res.redirect(`/admin/teams?done=added#${encodeURIComponent(team)}`);
});

app.post('/admin/teams/:team/rename', requireAdmin, form, async (req, res) => {
  const { team } = req.params;
  const newName = req.body?.name;
  try {
    await emails.renameTeam(team, newName);
  } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    return sendTeamsPage(res.status(422), { nameError: err.message, newName, at: team });
  }
  res.redirect(`/admin/teams?done=renamed#${encodeURIComponent(team)}`);
});

app.post('/admin/teams/:team/delete', requireAdmin, async (req, res) => {
  await emails.deleteTeam(req.params.team);
  res.redirect('/admin/teams?done=deleted');
});

app.post('/admin/teams/:team/change', requireAdmin, form, async (req, res) => {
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
      return sendTeamsPage(res.status(422), { editError: err.message, editing: address, newAddress: req.body.to, at: team });
    }
    return res.redirect(`/admin/teams?done=edited#${encodeURIComponent(team)}`);
  }
  const { teams } = await emails.readTeams();
  if (!config.mail || !emails.recipients(teams, [team]).includes(address)) return res.redirect('/admin/teams');
  try {
    await emails.send([address], emails.testMessage);
  } catch (err) {
    return sendTeamsPage(res.status(502), { error: emails.sendProblem(err), at: team });
  }
  res.redirect('/admin/teams?done=tested');
});

// ---- Uploading, open to everyone ----

// Files go from the browser straight to storage in parts, because Vercel refuses large
// request bodies: start here, PUT each part to the address given, then finish.
const json = express.json({ limit: '10kb' });

app.post('/api/uploads', json, async (req, res) => {
  const visitor = auth.isAdmin(req) ? null : auth.visitorId(req); // visitors have a daily limit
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
  const admin = auth.isAdmin(req);
  let build;
  try {
    build = await builds.finishUpload(id, { ...linkSettings(req.body, { maxDays: admin ? undefined : config.visitorLinkDays }), ...(admin && { ...readLabels(req.body), tickets: readTickets(req.body) }) });
  } catch (err) {
    if (!admin) auth.recordFailure(`upload|${auth.visitorId(req)}`);
    throw err;
  }
  if (build.password_hash && !admin) auth.unlock(req, res, build); // they just chose the password
  if (!admin) {
    const from = { ...deviceOf(req.headers), ...(config.hosted && placeOf(req.headers)) };
    await builds.addNotice(noticeOf(build, from)).catch((err) => console.error('Admin not notified:', err)); // the link itself still works
  }
  const emailed = await emailLink(build, `${baseUrl(req)}/b/${id}`, { admin, chosen: req.body?.teams });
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
    res.json({ sent: await emails.send(addresses, await emails.visitorMessage(build, `${baseUrl(req)}/b/${id}`, note)) });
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
  res.status(404).send(views.messagePage('Build not found', `The link may be mistyped, or the build may have been deleted. Builds are kept for ${config.keepDays} days.`));
}

app.get('/admin/:id', requireAdmin, loadBuild, async (req, res) => {
  const base = baseUrl(req);
  const { id } = req.build;
  const [apps, feedback, visits] = await Promise.all([
    builds.listApps([req.build]),
    builds.listFeedback(id),
    builds.listVisits(id),
    req.build.visitor && builds.markRead(id).catch((err) => console.error(err)), // before the page asks how many are unread
  ]);
  res.send(
    views.managePage(req.build, {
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

app.post('/admin/:id', requireAdmin, loadBuild, form, async (req, res) => {
  await builds.saveSettings(req.build.id, { ...linkSettings(req.body, { build: req.build }), ...readLabels(req.body), tickets: readTickets(req.body) });
  res.redirect(`/admin/${req.build.id}?saved`);
});

app.post('/admin/:id/delete', requireAdmin, loadBuild, async (req, res) => {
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

function requireAccess(req, res, next) {
  res.set('Cache-Control', 'private, no-cache');
  if (req.build.expires_at && req.build.expires_at < Date.now() && !auth.isAdmin(req)) {
    return res.status(410).send(views.messagePage('This link has expired', 'Ask the person who sent it for a new one.'));
  }
  if (!auth.canOpen(req, req.build)) return res.status(401).send(views.unlockPage(req.build));
  next();
}
const shared = [loadBuild, requireAccess];

async function sendInstallPage(req, res, extra) {
  const base = baseUrl(req);
  const build = await builds.withDetails(req.build);
  const manifest = `${base}/b/${build.id}/manifest.plist?t=${auth.installToken(build)}`;
  res.send(
    installPage(build, {
      installUrl: `itms-services://?action=download-manifest&url=${encodeURIComponent(manifest)}`,
      secure: base.startsWith('https://'),
      link: `${base}/b/${build.id}`,
      keepDays: config.keepDays,
      ...extra,
    }),
  );
}

app.get('/b/:id', shared, async (req, res) => {
  const sent = 'thanks' in req.query;
  if (req.method === 'GET' && !sent && !auth.isAdmin(req)) {
    await builds.countView(req.build.id).catch((err) => console.error(err)); // never block the page over the count
  }
  res.set('Accept-CH', DEVICE_HINTS);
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
    const visit = { ...deviceOf(req.headers, { code: req.query.device, os: req.query.os }), ...(config.hosted && placeOf(req.headers)) };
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

app.get('/b/:id/icon', shared, async (req, res, next) => {
  const file = req.build.has_icon && (await builds.getIcon(req.build.id));
  if (!file) return next();
  const type = { 0x89: 'png', 0xff: 'jpeg', 0x3c: 'svg+xml' }[file[0]] ?? 'webp';
  res.type(`image/${type}`).send(file);
});

app.get('/b/:id/qr.svg', shared, async (req, res) => {
  res.type('svg').send(await qrCode(`${baseUrl(req)}/b/${req.build.id}`));
});

app.get('/b/:id/manifest.plist', shared, (req, res, next) => {
  const { build } = req;
  if (build.platform !== 'ios') return next();
  // iOS says which device this is now, but may not when it fetches the build itself.
  const device = installer(req.get('user-agent'));
  const about = device ? `&device=${device.code}&os=${device.os}` : '';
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

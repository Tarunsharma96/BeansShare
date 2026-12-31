import crypto from 'node:crypto';
import { config } from './config.js';
import { BuildError, parseBuild } from './parse.js';
import { createDiskStore } from './store-disk.js';
import { createR2Store } from './store-r2.js';
import { dayOf, TREND_DAYS } from './stat.js';
import { decodeVisit, encodeVisit } from './visits.js';

// meta/{id}.json     a build's details
// pending/{id}.json  an upload in progress
// files/{id}         the APK or IPA
// icons/{id}         its icon
// feedback/{id}/     what testers sent
// downloads/{id}/    which devices downloaded it, and where (visits.js)
// notices/unread/     uploads by visitors that no admin has looked at yet
// notices/read/       the ones they have
// notices/unread-index.json  the ids of the unread ones, so counting them takes one small read
// inbox/{code}.json  the builds shared with one person's teams, and which of them they've opened
// apps/{id}.json     an app with a permanent link to its newest build
// settings/          teams that are sent new links (emails.js), and what each role can do (access.js)
// people/            who has signed in (access.js)

const DAY = 24 * 60 * 60 * 1000;
export const PART_SIZE = 10 * 1024 * 1024; // R2 needs equal parts of at least 5 MB

export const MIME = { android: 'application/vnd.android.package-archive', ios: 'application/octet-stream' };
export const store = config.r2 && !config.missing.length ? createR2Store(config.r2) : createDiskStore(config.dataDir);

// What one visitor can upload in 24 hours. The admin has no daily limit.
const DAILY_UPLOADS = 20;
const DAILY_BYTES = 2 * 1024 ** 3;

const isId = (id) => /^[\w-]{11}$/.test(id);
const metaKey = (id) => `meta/${id}.json`;
const pendingKey = (id) => `pending/${id}.json`;
export const fileKey = (id) => `files/${id}`;
const iconKey = (id) => `icons/${id}`;
const feedbackPrefix = (id) => `feedback/${id}/`;
const MAX_FEEDBACK = 500; // per build
const unreadKey = (id) => `notices/unread/${id}.json`;
const readKey = (id) => `notices/read/${id}.json`;
const inboxKey = (code) => `inbox/${code}.json`;
const MAX_INBOX = 100; // per person; the oldest make way
const UNREAD_INDEX = 'notices/unread-index.json';
const visitPrefix = (id) => `downloads/${id}/`;
const MAX_VISITS = 1000; // per build; later downloads are only counted
const isOld = (build) => build.created_at <= Date.now() - config.keepDays * DAY;

const decode = (object) => object && JSON.parse(object.body.toString('utf8'));
const encode = (value) => Buffer.from(JSON.stringify(value));

async function readAll(prefix) {
  const objects = await Promise.all((await store.list(prefix)).map((key) => store.get(key)));
  return objects.filter(Boolean).map(decode); // one may be deleted between listing and reading
}

async function removeBuild(id) {
  // Details go last: if a step fails, the build is still listed and can be deleted again.
  await store.delete(fileKey(id));
  await store.delete(iconKey(id));
  const extras = await Promise.all([store.list(feedbackPrefix(id)), store.list(visitPrefix(id))]);
  await Promise.all(extras.flat().map((key) => store.delete(key)));
  await store.delete(metaKey(id));
}

/** Deletes builds together with their notifications. */
async function removeBuilds(ids) {
  if (!ids.length) return;
  await dropNotices(ids).catch((err) => console.error('Notifications not deleted:', err)); // the daily cleanup tries again
  await Promise.all(ids.map(removeBuild));
}
export const deleteBuild = (id) => removeBuilds([id]);

/** Deletes several builds and returns how many there were. */
export async function deleteBuilds(ids) {
  const found = [];
  for (const id of new Set(ids)) if (await getBuild(id)) found.push(id); // others are already gone, or not an id at all
  await removeBuilds(found);
  return found.length;
}

/** Current builds, newest first. Deletes the ones kept for the full time. */
export async function listBuilds() {
  const all = await readAll('meta/');
  await removeBuilds(all.filter(isOld).map((build) => build.id));
  return numberUploads(all.filter((build) => !isOld(build)).sort((a, b) => b.created_at - a.created_at));
}

export const sameVersion = (a, b) =>
  Boolean(a.bundle_id) && ['platform', 'bundle_id', 'version', 'build_number'].every((key) => a[key] === b[key]);

/**
 * Numbers the uploads of each app version, oldest first, as upload_number.
 * A number is saved with its build, so it stays the same when another upload is deleted.
 */
function numberUploads(list) {
  const numbered = [];
  for (const build of [...list].reverse()) {
    const last = numbered.findLast((other) => sameVersion(other, build));
    numbered.push({ ...build, upload_number: build.upload_number ?? (last?.upload_number ?? 0) + 1 });
  }
  return numbered.reverse();
}

/** Whether a build needs its number shown: its version was uploaded more than once. */
export const isRepeat = (build, list) => build.upload_number > 1 || list.some((other) => other.id !== build.id && sameVersion(other, build));

export async function getBuild(id) {
  const build = isId(id) ? decode(await store.get(metaKey(id))) : null;
  if (!build || !isOld(build)) return build;
  await deleteBuild(id);
  return null;
}

/** Applies `change` to the latest details, retrying if someone else saved in between. */
async function update(id, change) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const object = await store.get(metaKey(id));
    if (!object) return;
    if (await store.put(metaKey(id), encode({ ...decode(object), ...change(decode(object)) }), { ifMatch: object.etag })) return;
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 50 * 2 ** attempt));
  }
  throw new Error(`Could not save build ${id}: too many changes at once`);
}

export const saveSettings = (id, settings) => update(id, () => settings);
/** Remembers codes of the people a build was emailed to (auth.addressCode), so they find it in their list. */
export const shareWith = (id, codes) => update(id, (build) => ({ shared_with: [...new Set([...(build.shared_with ?? []), ...codes])] }));
export const countDownload = (id) => update(id, (build) => ({ downloads: build.downloads + 1 }));
/** Remembers the device and place of a download. */
export async function recordVisit(build, visit) {
  if (build.downloads < MAX_VISITS) await store.put(`${visitPrefix(build.id)}${encodeVisit({ ...visit, at: Date.now() })}`, Buffer.from('1'));
}
/** Newest first. */
export const listVisits = async (id) =>
  (await store.list(visitPrefix(id))).map((key) => decodeVisit(key.slice(visitPrefix(id).length))).filter(Boolean).sort((a, b) => b.at - a.at);
/** Every build's downloads, read from the file names alone. */
export const listAllVisits = async () => (await store.list('downloads/')).map((key) => decodeVisit(key.split('/').pop())).filter(Boolean);

/** Counts a page view, in total and for the day. */
export const countView = (id) =>
  update(id, (build) => {
    const today = dayOf(Date.now());
    const recent = Object.entries(build.views_on ?? {}).filter(([day]) => day > today - TREND_DAYS);
    return { views: (build.views ?? 0) + 1, views_on: { ...Object.fromEntries(recent), [today]: (build.views_on?.[today] ?? 0) + 1 } };
  });
export const getIcon = async (id) => (await store.get(iconKey(id)))?.body;

/** Fills in details for builds uploaded before they were collected. */
export async function withDetails(build) {
  if (build.details) return build;
  let details = {};
  try {
    ({ details } = await parseBuild((start, end) => store.readRange(fileKey(build.id), start, end), build.size));
  } catch (err) {
    if (!(err instanceof BuildError)) return build; // storage trouble: try again next time
  }
  await update(build.id, () => ({ details }));
  return { ...build, details };
}

// ---- Apps: every build of the same app, behind one permanent link ----

const appKey = (id) => `apps/${id}.json`;
const sameApp = (a, b) => a.platform === b.platform && a.bundle_id === b.bundle_id;

/**
 * All apps, adding any the admin has uploaded since. Their ids can't be guessed from the
 * bundle ID, and are saved so that links keep working if the signing key ever changes.
 */
export async function listApps(builds) {
  const apps = await readAll('apps/');
  for (const build of builds) {
    const { platform, bundle_id, name, visitor } = build;
    if (visitor || !bundle_id || apps.some((app) => sameApp(app, build))) continue;
    const id = crypto.createHmac('sha256', config.secret).update(`app|${platform}|${bundle_id}`).digest('base64url').slice(0, 11);
    const app = { id, platform, bundle_id, name };
    await store.put(appKey(id), encode(app));
    apps.push(app);
  }
  return apps;
}

export const appOf = (build, apps) => apps.find((app) => sameApp(app, build));

/** An app with its builds, newest first, and the one its link opens. The app stays when its builds are gone. */
export async function getApp(id) {
  const app = isId(id) ? decode(await store.get(appKey(id))) : null;
  if (!app) return null;
  const builds = (await listBuilds()).filter((build) => sameApp(app, build));
  // Anyone can upload a file with this bundle ID, so visitors' builds must never reach the app's testers.
  const latest = builds.find((build) => !build.visitor && !(build.expires_at && build.expires_at < Date.now()));
  return { ...app, name: builds.find((build) => !build.visitor)?.name ?? app.name, builds, latest };
}

// ---- Feedback ----

/** Newest first. */
export const listFeedback = async (id) => (await readAll(feedbackPrefix(id))).sort((a, b) => b.created_at - a.created_at);

export const isEmail = (text) => text.length <= 254 && /^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/.test(text);

/** Saves a tester's rating. Throws a BuildError if something in it needs fixing. */
export async function addFeedback(id, { rating, email, comment }) {
  if (!/^[1-5]$/.test(rating)) throw new BuildError('Choose a rating from 1 to 5 stars.');
  const address = String(email ?? '').trim();
  if (address && !isEmail(address)) {
    throw new BuildError('Check the email address, or leave it empty.');
  }
  if ((await store.list(feedbackPrefix(id))).length >= MAX_FEEDBACK) throw new BuildError('This build can’t take any more feedback.');
  const entry = { rating: Number(rating), email: address, comment: String(comment ?? '').trim().slice(0, 2000), created_at: Date.now() };
  await store.put(`${feedbackPrefix(id)}${crypto.randomBytes(8).toString('base64url')}.json`, encode(entry));
}

// ---- Notifications ----
// One file per build, named after its id so there can't be two. It moves from unread/ to read/ when an admin
// opens the build. The files are what counts: storage can't change several of them at once, so the index may
// miss a change that was cut off. Opening the panel compares the two and repairs it.

const readIndex = async () => {
  const object = await store.get(UNREAD_INDEX);
  return { ids: decode(object)?.ids ?? [], etag: object?.etag };
};
/** Returns false if the index changed after it was read. */
const writeIndex = (ids, etag) => store.put(UNREAD_INDEX, encode({ ids }), etag ? { ifMatch: etag } : { ifNew: true });

async function changeIndex(change) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { ids, etag } = await readIndex();
    const next = [...new Set(change(ids))];
    if (next.length === ids.length && next.every((id) => ids.includes(id))) return;
    if (await writeIndex(next, etag)) return;
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 50 * 2 ** attempt));
  }
  throw new Error('Could not update the unread notifications: too many changes at once');
}

export async function addNotice(notice) {
  await store.put(unreadKey(notice.id), encode({ ...notice, is_read: false }));
  await changeIndex((ids) => [...ids, notice.id]);
}

export async function markRead(id) {
  const notice = decode(await store.get(unreadKey(id)));
  if (!notice) return;
  await store.put(readKey(id), encode({ ...notice, is_read: true, read_at: Date.now() }));
  await store.delete(unreadKey(id));
  await changeIndex((ids) => ids.filter((each) => each !== id));
}

async function dropNotices(ids) {
  await Promise.all(ids.flatMap((id) => [store.delete(unreadKey(id)), store.delete(readKey(id))]));
  await changeIndex((unread) => unread.filter((id) => !ids.includes(id)));
  await Promise.all((await store.list('inbox/')).map((key) => dropFrom(key, ids)));
}

export const unreadIds = async () => (await readIndex()).ids;

/** The unread notifications, newest first. */
export async function listUnread() {
  const { ids, etag } = await readIndex(); // before the files, so a change made meanwhile is never overwritten
  const notices = (await readAll('notices/unread/')).filter((notice) => !isOld(notice)).sort((a, b) => b.created_at - a.created_at);
  if (notices.length !== ids.length || notices.some(({ id }) => !ids.includes(id))) await writeIndex(notices.map(({ id }) => id), etag);
  return notices;
}

// Visitors' uploads are for all admins together: once one of them has looked, the others needn't. Builds shared
// with a team are for each of its members, so everyone has a file of their own. Counting takes one small read.

async function changeInbox(key, change) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const object = await store.get(key);
    const next = change(decode(object)?.notices ?? []);
    if (!next) return;
    const notices = next.filter((notice) => !isOld(notice)).slice(0, MAX_INBOX);
    if (await store.put(key, encode({ notices }), object ? { ifMatch: object.etag } : { ifNew: true })) return;
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 50 * 2 ** attempt));
  }
  throw new Error('Could not update someone’s notifications: too many changes at once');
}

const dropFrom = (key, ids) => changeInbox(key, (notices) => (notices.some(({ id }) => ids.includes(id)) ? notices.filter(({ id }) => !ids.includes(id)) : null));

/** Tells one person about a build, unless they already know. `code` stands for their address. */
export const tellPerson = (code, notice) => changeInbox(inboxKey(code), (notices) => (notices.some(({ id }) => id === notice.id) ? null : [notice, ...notices]));

export const markSharedRead = (code, id) =>
  changeInbox(inboxKey(code), (notices) => (notices.some((each) => each.id === id && !each.read_at) ? notices.map((each) => (each.id === id ? { ...each, read_at: Date.now() } : each)) : null));

/** The shared builds one person hasn't opened yet, newest first. */
export const unreadShared = async (code) => (decode(await store.get(inboxKey(code)))?.notices ?? []).filter((notice) => !notice.read_at && !isOld(notice));

export const dropShared = (code, ids) => dropFrom(inboxKey(code), ids);
export const deleteInbox = (code) => store.delete(inboxKey(code));

/** Deletes notifications whose build is gone, in case deleting one was cut off. */
export async function sweepNotices() {
  const keys = (await Promise.all(['notices/unread/', 'notices/read/'].map((prefix) => store.list(prefix)))).flat(); // before the builds, so a new upload isn't mistaken for one
  if (!keys.length) return;
  const builds = new Set((await store.list('meta/')).map((key) => key.slice('meta/'.length)));
  const lost = keys.map((key) => key.split('/').pop()).filter((name) => !builds.has(name)).map((name) => name.replace('.json', ''));
  if (lost.length) await dropNotices(lost);
}

// ---- Uploading ----

const abandon = async ({ id, uploadId }) => {
  await store.abortUpload(fileKey(id), uploadId);
  await store.delete(pendingKey(id));
};

/** Removes builds past their time and uploads nobody finished. */
export async function cleanUp() {
  await listBuilds();
  const pending = await readAll('pending/');
  await Promise.all(pending.filter((upload) => upload.created_at < Date.now() - DAY).map(abandon));
}

const total = (items) => items.reduce((sum, item) => sum + item.size, 0);

/** Space held for uploads in progress. It counts towards the storage limit. */
export const pendingBytes = async () => total(await readAll('pending/'));

export async function startUpload({ filename, size, visitor = null }) {
  if (!Number.isSafeInteger(size) || size <= 0) throw new BuildError('This file is empty.');
  const max = visitor ? config.visitorUploadBytes : config.maxUploadBytes;
  if (size > max) throw new BuildError(`This file is over the ${max / 1024 / 1024} MB limit.`);
  await cleanUp();
  const all = [...(await readAll('meta/')), ...(await readAll('pending/'))];
  const today = all.filter((item) => visitor && item.visitor === visitor && item.created_at > Date.now() - DAY);
  if (today.length >= DAILY_UPLOADS || (visitor && total(today) + size > DAILY_BYTES)) {
    throw new BuildError(`You’ve reached the daily limit of ${DAILY_UPLOADS} uploads or ${DAILY_BYTES / 1024 ** 3} GB. Try again tomorrow.`);
  }
  if (total(all) + size > config.maxStorageBytes) {
    throw new BuildError(visitor
      ? 'Storage is full right now. Try again later.'
      : `Storage is full (${config.maxStorageBytes / 1024 ** 3} GB). Delete a build you no longer need, then try again.`);
  }

  const id = crypto.randomBytes(8).toString('base64url');
  const name = String(filename || 'app').split(/[\\/]/).pop().slice(0, 200);
  const uploadId = await store.startUpload(fileKey(id), {
    type: /\.apk$/i.test(name) ? MIME.android : MIME.ios,
    // Only a fallback: download links ask for a better name.
    disposition: `attachment; filename="${name.replace(/[^\w.-]+/g, '-')}"`,
  });
  await store.put(pendingKey(id), encode({ id, uploadId, filename: name, size, visitor, created_at: Date.now() }));
  const count = Math.ceil(size / PART_SIZE);
  const parts = await Promise.all(Array.from({ length: count }, (_, i) => store.partUrl(fileKey(id), uploadId, i + 1)));
  return { id, partSize: PART_SIZE, parts };
}

const clip = (text) => text && text.slice(0, 200);

/** Turns a finished upload into a build. `settings` are its notes, password_hash, expires_at, type, tag, client, tickets, shared_teams and uploaded_by. */
export async function finishUpload(id, settings) {
  const upload = isId(id) ? decode(await store.get(pendingKey(id))) : null;
  if (!upload) throw new BuildError('This upload is no longer available. Start it again.');
  const { filename, size, uploadId, visitor } = upload;
  if (!(await store.finishUpload(fileKey(id), uploadId, size))) {
    await abandon(upload);
    throw new BuildError('Some of the file didn’t arrive. Try uploading it again.');
  }
  try {
    const info = await parseBuild((start, end) => store.readRange(fileKey(id), start, end), size);
    if (info.icon) await store.put(iconKey(id), info.icon);
    const build = {
      id,
      platform: info.platform,
      name: clip(info.name) || filename,
      bundle_id: clip(info.bundleId),
      version: clip(info.version),
      build_number: clip(info.buildNumber),
      min_os: clip(info.minOs),
      signing: info.signing,
      details: info.details,
      filename,
      size,
      has_icon: Boolean(info.icon),
      ...settings,
      downloads: 0,
      views: 0,
      visitor,
      created_at: Date.now(),
    };
    const [numbered] = numberUploads([build, ...(await listBuilds())]);
    await store.put(metaKey(id), encode(numbered));
    return numbered;
  } catch (err) {
    await deleteBuild(id);
    throw err;
  } finally {
    await store.delete(pendingKey(id));
  }
}

export async function cancelUpload(id) {
  const upload = isId(id) ? decode(await store.get(pendingKey(id))) : null;
  if (upload) await abandon(upload);
}

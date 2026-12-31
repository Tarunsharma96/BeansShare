import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import zlib from 'node:zlib';
import * as plist from 'plist';
import yauzl from 'yauzl';
import { parseApk, readTable, resolve } from '../lib/apk.js';
import { drawIcon } from '../lib/drawable.js';
import { parseBuild } from '../lib/parse.js';
import { createDiskStore } from '../lib/store-disk.js';
import { createR2Store } from '../lib/store-r2.js';
import { placeName, withRegions } from '../lib/places.js';
import { decode, findAddresses } from '../public/addresses.js';
import { decodeVisit, deviceOf, encodeVisit, installer, placeOf } from '../lib/visits.js';
import { startGoogle } from './google-server.js';
import { startMailServer } from './mail-server.js';

// Runs on local storage. To run against S3-compatible storage instead, set the
// R2_* settings to an empty test bucket: R2_ACCOUNT_ID, R2_BUCKET and both keys.
const r2 = process.env.R2_BUCKET && {
  endpoint: process.env.R2_ACCOUNT_ID,
  bucket: process.env.R2_BUCKET,
  accessKeyId: process.env.R2_ACCESS_KEY_ID,
  secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
};

const fixture = (name) => path.join(import.meta.dirname, 'fixtures', name);
const port = 20000 + (process.pid % 40000); // so two runs can happen at once
const base = `http://localhost:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shareapk-'));
const store = r2 ? createR2Store(r2) : createDiskStore(dataDir);
let server;
let mail;
let google;
let cookie;

const call = (url, options = {}) => fetch(base + url, { redirect: 'manual', ...options });
const admin = (url, options = {}) => call(url, { ...options, headers: { cookie, ...options.headers } });
const post = (fields) => ({ method: 'POST', body: new URLSearchParams(fields) });
const sendJson = (body) => ({ method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const parse = (name) => {
  const file = fs.readFileSync(fixture(name));
  return parseBuild(async (start, end) => file.subarray(start, end), file.length);
};
/** Uploads the way the page does. `size` can be set to claim something other than the truth. */
async function upload(name, body = fs.readFileSync(fixture(name)), size = body.length, settings = {}, send = admin) {
  const started = await send('/api/uploads', sendJson({ filename: name, size }));
  if (started.status !== 201) return started;
  const { id, partSize, parts } = await started.json();
  for (const [i, url] of parts.entries()) {
    const options = { method: 'PUT', body: body.subarray(i * partSize, (i + 1) * partSize) };
    assert.equal((await (r2 ? fetch(url, options) : send(url, options))).status, 200);
  }
  return send(`/api/uploads/${id}/finish`, sendJson(settings));
}
/** Gets a file the way a phone does, following the redirect to storage. */
const get = (url, options) => call(url, { redirect: 'follow', ...options });
const leftovers = async () => (await Promise.all(['meta/', 'pending/', 'files/', 'icons/', 'feedback/'].map((p) => store.list(p)))).flat();
const cookieOf = (res) => res.headers.getSetCookie().map((each) => each.split(';')[0]).find((each) => !each.endsWith('='));

before(async () => {
  mail = await startMailServer();
  google = await startGoogle();
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(import.meta.dirname, '..'),
    env: { ...process.env, PORT: port, DATA_DIR: dataDir, ADMIN_PASSWORD: 'test-only', CRON_SECRET: 'test-cron', PUBLIC_URL: 'https://builds.example.com', MAX_UPLOAD_MB: '25', VISITOR_MAX_UPLOAD_MB: '10', VISITOR_LINK_DAYS: '5', MAX_STORAGE_GB: '0.04',
      // Always the pretend Google, for the same reason.
      GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', GOOGLE_TEST_SERVER: google.url, COMPANY_DOMAIN: 'example.com',
      // Always the pretend server, whatever account .env has.
      SMTP_HOST: '127.0.0.1', SMTP_PORT: mail.port, SMTP_USER: 'builds@example.com', SMTP_PASSWORD: 'mail-test', MAIL_FROM: 'builds@example.com' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('exit', () => reject(new Error('The server did not start')));
  });
  const res = await call('/admin/login', post({ password: 'test-only' }));
  assert.equal(res.status, 302);
  cookie = cookieOf(res);
});

after(() => {
  server.kill();
  mail.close();
  google.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

/** Colour of the first pixel, for 8-bit RGBA images whose first row is unfiltered or Sub-filtered. */
function firstPixel(png) {
  const parts = [];
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) {
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  return [...zlib.inflateSync(Buffer.concat(parts)).subarray(1, 5)];
}

test('reads APK details in every resource table encoding', async () => {
  for (const [name, minOs] of [['app.apk', '26'], ['compact.apk', '34'], ['adaptive-sparse.apk', '34']]) {
    const { icon, ...info } = await parse(name);
    assert.deepEqual(info, {
      platform: 'android', name: 'Trail & Log', bundleId: 'com.example.traillog',
      version: '2.4.1', buildNumber: '241', minOs, signing: null,
      details: { target_os: '35', screens: ['Small', 'Normal', 'Large', 'Extra large'], densities: ['mdpi', 'xxhdpi', 'xxxhdpi'], architectures: [], debuggable: false },
    }, name);
    assert.match(icon.toString(), /^<svg .*<image [^>]*data:image\/png;base64,/, name);
  }
});

test('uses the image icon when the modern one can’t be drawn', async () => {
  const files = new Map();
  const zip = await yauzl.openPromise(fixture('app.apk'));
  for await (const entry of zip.eachEntry()) {
    const parts = [];
    for await (const part of await zip.openReadStreamPromise(entry)) parts.push(part);
    files.set(entry.fileName, Buffer.concat(parts));
  }
  const read = async (name) => (files.get(name)?.includes(Buffer.from('adaptive-icon')) || files.get(name)?.includes(Buffer.from('adaptive-icon', 'utf16le')) ? Buffer.from('broken') : files.get(name) ?? null);
  const { icon } = await parseApk({ entries: [...files.keys()].map((fileName) => ({ fileName })), read });
  assert.equal(icon.readUInt32BE(16), 192);
});

test('draws vector icons, safely', async () => {
  const element = (name, attrs = {}, children = []) => ({ name, attrs: new Map(Object.entries(attrs).map(([id, v]) => [Number(id), v])), children });
  const colour = (data) => ({ type: 0x1c, data, string: null });
  const string = (value) => ({ type: 3, data: 0, string: value });
  const path = element('path', { 0x01010404: colour(0x80ff0000), 0x01010405: string('M0,0"/><script>h9') });
  const icon = (background, foreground) => [element('adaptive-icon', {}, [background, element('foreground', {}, [foreground])])];
  const tools = { readXml: () => [], isBitmap: () => false, resolve: (v) => (v ? [v] : []) };
  const zip = { read: async () => null };
  const black = element('background', { 0x01010199: { type: 1, data: 0x0106000c, string: null } });
  const svg = String(await drawIcon(zip, icon(black, element('vector', {}, [element('group', {}, [path])])), null, tools));
  assert.match(svg, /fill="rgb\(0 0 0\)" fill-opacity="1"/);
  assert.match(svg, /fill="rgb\(255 0 0\)" fill-opacity="0\.50/);
  assert.doesNotMatch(svg, /<script/);
  await assert.rejects(drawIcon(zip, icon(black, element('ripple')), null, tools), /Can't draw ripple/);
});

test('reads IPA details and converts its icon', async () => {
  const { icon, ...info } = await parse('app.ipa');
  assert.deepEqual(info, {
    platform: 'ios', name: 'Trail Log', bundleId: 'com.example.traillog', version: '2.4.1', buildNumber: '241', minOs: '16.0',
    signing: { type: 'ad-hoc', devices: 2, expires: Date.parse('2040-01-01T00:00:00Z') },
    details: { devices: [], sdk: null },
  });
  assert.deepEqual(firstPixel(icon), [230, 120, 20, 255]);
});

test('managing builds needs the admin password', async () => {
  const { id } = await (await upload('app.apk')).json();
  const page = await (await call('/admin')).text();
  assert.match(page, /action="\/admin\/login"/);
  assert.ok(!page.includes(id));
  assert.equal((await call(`/admin/${id}`)).headers.get('location'), '/login');
  assert.equal((await call(`/admin/${id}`, post({ notes: 'x' }))).headers.get('location'), '/login');
  assert.equal((await call(`/admin/${id}/delete`, { method: 'POST' })).headers.get('location'), '/login');
  assert.equal((await call(`/b/${id}`)).status, 200, 'not deleted');
  assert.equal((await call('/builds')).headers.get('location'), '/admin');
  await admin(`/admin/${id}/delete`, { method: 'POST' });
  assert.equal((await call('/admin/login', post({ password: 'wrong' }))).status, 401);
  assert.equal((await call('/admin', { headers: { cookie: 'session=99999999999999.forged' } })).headers.get('set-cookie'), null);
  assert.match(await (await call('/admin', { headers: { cookie: 'session=99999999999999.forged' } })).text(), /Admin sign in/);

  // The two ways to sign in each have their own page.
  assert.doesNotMatch(page, /name="email"|action="\/login"/);
  assert.match(page, /href="\/login"/);
  const own = await (await call('/login')).text();
  assert.match(own, /name="email"/);
  assert.doesNotMatch(own, /admin/i, 'says nothing about the admin password');
  assert.equal((await admin('/login')).headers.get('location'), '/admin', 'already signed in');
  assert.equal((await call('/admin/login')).headers.get('location'), '/admin');
  assert.match(await (await call('/')).text(), /<a href="\/login">Sign in<\/a>/);
});

test('anyone can upload, within a daily limit', async () => {
  const visitor = (name, settings) => upload(name, undefined, undefined, settings, call);
  const res = await visitor('app.apk', { password: 'maps' });
  assert.equal(res.status, 201);
  const { id, url } = await res.json();
  assert.equal(url, `/b/${id}`);
  assert.equal((await call(`/b/${id}/qr.svg`)).status, 401);
  assert.equal((await call(`/b/${id}/qr.svg`, { headers: { cookie: cookieOf(res) } })).status, 200, 'the uploader sees their QR code');
  assert.match(await (await admin('/admin')).text(), new RegExp(id));
  assert.equal((await call(`/api/uploads/${id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await admin(`/b/${id}`)).status, 200, 'a finished build can’t be cancelled');

  const ids = [id];
  while (ids.length < 20) ids.push((await (await visitor('app.apk')).json()).id);
  const refused = await visitor('app.apk');
  assert.equal(refused.status, 422);
  assert.match((await refused.json()).error, /daily limit/);
  const own = await upload('app.apk');
  assert.equal(own.status, 201, 'the admin isn’t limited');
  ids.push((await own.json()).id);
  await Promise.all(ids.map((each) => admin(`/admin/${each}/delete`, { method: 'POST' })));
});

test('visitors get their own ready screen, with when the link ends', async () => {
  const visitorPage = await (await call('/')).text();
  assert.match(visitorPage, /Your app is ready/);
  assert.match(visitorPage, /data-type="ipa">iOS \.ipa<.*data-type="apk">Android \.apk</);
  assert.doesNotMatch(visitorPage, /Manage build|class="emailed"/);
  const adminPage = await (await admin('/admin')).text();
  assert.match(adminPage, /Manage build/);
  assert.doesNotMatch(adminPage, /Your app is ready|Email testers/);

  const DAY = 24 * 60 * 60 * 1000;
  for (const [expires, days] of [['3', 3], ['5', 5], ['14', 5], ['', 5], ['x', 5]]) {
    const { id, ends } = await (await upload('app.apk', undefined, undefined, { expires }, call)).json();
    assert.ok(Math.abs(ends - Date.now() - days * DAY) < 60000);
    await admin(`/admin/${id}/delete`, { method: 'POST' });
  }
});

test('visitors can upload smaller files than the admin', async () => {
  const MB = 1024 * 1024;
  const start = (send, size) => send('/api/uploads', sendJson({ filename: 'app.apk', size }));
  const refused = await start(call, 10 * MB + 1);
  assert.equal(refused.status, 422);
  assert.match((await refused.json()).error, /over the 10 MB limit/);
  assert.match(await (await call('/')).text(), new RegExp(`data-max="${10 * MB}"`));
  assert.match(await (await admin('/admin/upload')).text(), new RegExp(`data-max="${25 * MB}"`));
  for (const [send, size] of [[call, 10 * MB], [admin, 10 * MB + 1]]) {
    const started = await start(send, size);
    assert.equal(started.status, 201);
    await send(`/api/uploads/${(await started.json()).id}`, { method: 'DELETE' });
  }
});

test('a visitor can email the link of their own build, within limits', async () => {
  mail.messages.length = 0;
  const share = async (settings = {}) => (await upload('app.apk', undefined, undefined, settings, call)).json();
  const email = async (id, body, send = call) => {
    const res = await send(`/api/builds/${id}/email`, sendJson(body));
    return [res.status, await res.json()];
  };
  const { id, emailKey: key } = await share({ password: 'maps1', notes: 'See https://evil.example' });
  const other = await share();
  assert.ok(!('emailKey' in (await (await upload('app.apk')).json())), 'the admin has teams instead');

  const [status, { sent }] = await email(id, { key, emails: ['Ann@example.com', 'ann@example.com ', 'bob@example.com'], message: 'Hello <b>there</b>' });
  assert.deepEqual([status, sent], [200, 2]);
  assert.deepEqual(mail.messages.map((m) => m.to.join()).sort(), ['ann@example.com', 'bob@example.com']);
  const text = mail.messages[0].text.replace(/=\r\n/g, '');
  assert.ok(text.includes(`/b/${id}`) && text.includes('Hello <b>there</b>') && text.includes('Hello &lt;b&gt;there&lt;/b&gt;'));
  assert.ok(text.includes('This build is locked') && !text.includes('maps1') && !text.includes('evil.example'), 'no password or release notes');

  mail.messages.length = 0;
  const refused = [
    [{ emails: ['ann@example.com'] }, /only email a link on the day/],
    [{ key: other.emailKey, emails: ['ann@example.com'] }, /only email a link on the day/],
    [{ key, emails: [] }, /at least one/],
    [{ key, emails: 'ann@example.com' }, /at least one/],
    [{ key, emails: ['ann@example.com', 'nope'] }, /“nope” isn’t/],
    [{ key, emails: ['ann@example.com,bob@example.com'] }, /isn’t a complete/],
    [{ key, emails: ['ann@example.com\r\nBcc: x@example.com'] }, /isn’t a complete/],
    [{ key, emails: Array.from({ length: 11 }, (_, i) => `t${i}@example.com`) }, /up to 10/],
    [{ key, emails: ['ann@example.com'], message: 'Go to evil.com/login' }, /web address/],
    [{ key, emails: ['ann@example.com'], message: 'x'.repeat(501) }, /500/],
    [{ key, emails: ['refused@example.com'] }, /was refused/],
  ];
  for (const [body, problem] of refused) {
    const [code, { error }] = await email(id, body);
    assert.equal(code, 422);
    assert.match(error, problem);
  }
  assert.equal(mail.messages.length, 0);

  // 2 sent and 1 refused so far. The limit is 30 a day.
  const ten = Array.from({ length: 10 }, (_, i) => `t${i}@example.com`);
  assert.equal((await email(id, { key, emails: ten }))[0], 200);
  assert.equal((await email(id, { key, emails: ten }))[0], 200);
  assert.match((await email(id, { key, emails: ten }))[1].error, /30 people a day/);
  assert.equal((await email(id, { key, emails: ten.slice(0, 7) }))[0], 200);
  assert.equal(mail.messages.length, 27);
  assert.doesNotMatch(String((await store.get('settings/visitor-emails.json')).body), /@/, 'addresses aren’t stored');
  mail.messages.length = 0;
  for (const each of await (await admin('/admin')).text().then((page) => [...page.matchAll(/name="id" value="([^"]+)"/g)])) await admin(`/admin/${each[1]}/delete`, { method: 'POST' });
  assert.equal((await email(id, { key, emails: ['ann@example.com'] }))[0], 422, 'the build is gone');
});

test('names the device and place of a download', () => {
  const device = (ua, more = {}, known) => {
    const { platform, model, os } = deviceOf({ 'user-agent': ua, ...more }, known);
    return [platform, model, os].join('|');
  };
  const daemon = 'com.apple.appstored/1.0 iOS/17.5.1 model/iPhone15,3 hwp/t8120 build/21F90 (6; dt:282) AMS/1';
  const safari = (os, version) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Mobile/15E148 Safari/604.1`;
  const chrome = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
  assert.deepEqual(installer(daemon), { code: 'iPhone15,3', os: '17.5.1' });
  assert.equal(device(daemon), 'ios|iPhone 14 Pro Max|iOS 17.5.1');
  assert.equal(device(daemon.replace('15,3', '99,1')), 'ios|iPhone (iPhone99,1)|iOS 17.5.1');
  assert.equal(device('nsurlsessiond', {}, { code: 'iPhone15,3', os: '18.0' }), 'ios|iPhone 14 Pro Max|iOS 18');
  assert.equal(device('x', {}, { code: ['iPhone15,3'], os: ['18.0'] }), 'other|Unknown device|', 'an address can repeat a value');
  assert.equal(device('x', {}, { code: '<b>', os: '18' }), 'other|Unknown device|');
  assert.equal(device(safari('17_5_1', '17.5')), 'ios|iPhone|iOS 17.5');
  assert.equal(device(safari('18_6', '26.1')), 'ios|iPhone|iOS 26.1');
  assert.equal(device(chrome), 'android|Android device|Android');
  assert.equal(device(chrome, { 'sec-ch-ua-model': '"Pixel 8"', 'sec-ch-ua-platform-version': '"15.0.0"' }), 'android|Pixel 8|Android 15');
  assert.equal(device('Mozilla/5.0 (Linux; Android 13; SM-S918B Build/TP1A) Chrome/110.0 Mobile'), 'android|Samsung SM-S918B|Android 13');
  assert.equal(device('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), 'other|Mac computer|');
  assert.equal(device(undefined), 'other|Unknown device|');

  const place = placeOf({ 'x-vercel-ip-country': 'BR', 'x-vercel-ip-city': 'S%C3%A3o%20Paulo', 'x-vercel-ip-latitude': '-23.5475', 'x-vercel-ip-longitude': '-46.6361' });
  assert.deepEqual(place, { country: 'BR', region: '', city: 'São Paulo', lat: -23.5, lon: -46.6 });
  assert.equal(placeOf({}), null);
  assert.deepEqual(placeOf({ 'x-vercel-ip-country': 'IN', 'x-vercel-ip-city': '%', 'x-vercel-ip-latitude': 'x' }), { country: 'IN', region: '', city: '', lat: null, lon: null });
  const named = (country, region, city) => placeName(placeOf({ 'x-vercel-ip-country': country, 'x-vercel-ip-country-region': region, 'x-vercel-ip-city': city }));
  assert.equal(named('IN', 'UP', 'D%C4%81dri'), 'Dādri, Uttar Pradesh, India');
  assert.equal(named('US', 'CA', 'San%20Francisco'), 'San Francisco, California, United States');
  assert.equal(named('US', 'TX', ''), 'Texas, United States');
  assert.equal(named('JP', '13', 'Tokyo'), 'Tokyo, Japan', 'a state without a known name is left out');
  assert.equal(named('IN', '<b>', 'Noida'), 'Noida, India');

  const visit = { at: 1766570000000, platform: 'android', model: 'Pixel 8', os: 'Android 15', ...place };
  assert.deepEqual(decodeVisit(encodeVisit(visit)), visit);
  const old = decodeVisit(Buffer.from(JSON.stringify([1, 'a', 'Pixel 8', '15', 'IN', 'Dādri', 28.6, 77.6])).toString('base64url')); // saved before states were
  const dadri = { ...old, region: 'UP' };
  assert.equal(decodeVisit(encodeVisit(dadri)).region, 'UP');
  assert.equal(placeName(old), 'Dādri, India');
  assert.deepEqual(withRegions([dadri, old]), [dadri, dadri], 'the same place isn’t listed twice');
  assert.equal(withRegions([dadri, { ...old, lat: 20 }])[1].region, '', 'another town with the same name');
  assert.ok(encodeVisit({ ...visit, region: 'ENG', model: '东'.repeat(99), city: '东'.repeat(99) }).length < 250, 'fits in a file name');
  assert.equal(decodeVisit('.DS_Store'), null);
});

test('the admin sees which devices downloaded a build', async () => {
  const daemon = { headers: { 'user-agent': 'com.apple.appstored/1.0 iOS/17.5.1 model/iPhone15,3 hwp/t8120 build/21F90 (6; dt:282) AMS/1' } };
  const local = (url) => url.replace('https://builds.example.com', '');
  const { id } = await (await upload('app.ipa')).json();
  const page = await call(`/b/${id}`);
  assert.match(page.headers.get('accept-ch'), /Sec-CH-UA-Model/);
  assert.match(await (await admin(`/admin/${id}`)).text(), /Each device that downloads/);

  const install = (await page.text()).match(/href="itms-services:[^"]*url=([^"]+)"/)[1];
  const manifest = plist.parse(await (await call(local(decodeURIComponent(install)), daemon)).text());
  assert.equal((await call(local(manifest.items[0].assets[0].url), { headers: { 'user-agent': 'nsurlsessiond' } })).status, 200);
  // Not on Vercel, so anyone could have sent these.
  await call(`/b/${id}/download`, { headers: { 'user-agent': '<b>Windows</b>', 'x-vercel-ip-country': 'FR', 'x-vercel-ip-city': 'Paris' } });

  const html = await (await admin(`/admin/${id}`)).text();
  assert.match(html, /<strong>iPhone 14 Pro Max<\/strong><span>iOS 17\.5\.1</);
  assert.match(html, /<strong>Windows computer<\/strong>/);
  assert.match(html, /<dt>Downloads<\/dt><dd class="value">2</);
  assert.doesNotMatch(html, /Paris|<b>Windows/);
  assert.equal((await call(`/admin/${id}`)).status, 302, 'only the admin');
  assert.equal((await store.list(`downloads/${id}/`)).length, 2);
  await admin(`/admin/${id}/delete`, { method: 'POST' });
  assert.deepEqual(await store.list(`downloads/${id}/`), []);
});

test('the admin is told about each build a visitor uploads, until they open it', async () => {
  const unread = async () => {
    const text = await (await admin('/admin/notifications')).text();
    return [Number(text.match(/data-count="(\d+)"/)[1]), text];
  };
  const count = async () => (await (await admin('/admin/notifications/count')).json()).unread;
  const file = async (state, id) => JSON.parse((await store.get(`notices/${state}/${id}.json`))?.body ?? 'null');
  assert.equal(await count(), 0, 'deleted with the builds of earlier tests');
  assert.equal((await unread())[0], 0);
  assert.match((await unread())[1], /No unread notifications/);
  for (const path of ['', '/count']) assert.equal((await call(`/admin/notifications${path}`)).status, 401, 'only admins');

  const own = await (await upload('app.ipa')).json();
  assert.equal((await unread())[0], 0, 'not about the admin’s own builds');
  const first = await (await upload('app.apk', undefined, undefined, {}, call)).json();
  assert.equal((await call(`/api/uploads/${first.id}/finish`, sendJson({}))).status, 422);
  const second = await (await upload('app.ipa', undefined, undefined, {}, call)).json();
  assert.equal(await count(), 2);
  assert.deepEqual([(await file('unread', first.id)).is_read, (await file('unread', first.id)).version], [false, '2.4.1']);
  const [total, text] = await unread();
  assert.equal(total, 2, 'one for each upload, also if it’s finished twice');
  assert.ok(text.indexOf(second.id) < text.indexOf(first.id), 'newest first');
  assert.match(text, /<strong>Trail &amp; Log<\/strong><span>Android 2\.4\.1 \(241\)<\/span><span><time data-clock/);

  assert.equal((await call(`/b/${first.id}`)).status, 200);
  assert.equal((await call(`/admin/${first.id}`)).status, 302);
  assert.equal((await unread())[0], 2, 'only an admin opening it counts');
  await admin(`/admin/${first.id}`);
  const [left, rest] = await unread();
  assert.equal(left, 1);
  assert.ok(!rest.includes(first.id) && rest.includes(second.id));
  assert.equal(await count(), 1);
  assert.equal(await file('unread', first.id), null);
  assert.equal((await file('read', first.id)).is_read, true, 'kept after it’s read');
  await admin(`/admin/${first.id}`); // again
  assert.equal(await count(), 1);

  // Cut off halfway: the files are right and the index isn't.
  for (const ids of [[], [first.id, second.id, 'aaaaaaaaaaa']]) {
    await store.put('notices/unread-index.json', Buffer.from(JSON.stringify({ ids })));
    assert.equal(await count(), ids.length);
    assert.equal((await unread())[0], 1);
    assert.equal(await count(), 1, 'opening the panel repairs it');
  }

  // Several at the same moment.
  const many = await Promise.all(Array.from({ length: 5 }, async () => (await upload('compact.apk', undefined, undefined, {}, call)).json()));
  assert.equal(await count(), 6);
  await Promise.all(many.slice(0, 3).map(({ id }) => admin(`/admin/${id}`)));
  assert.equal(await count(), 3);
  await admin('/admin/delete', post(many.map(({ id }) => ['id', id])));
  assert.equal(await count(), 1);
  for (const { id } of many) assert.deepEqual([await file('unread', id), await file('read', id)], [null, null]);

  // Left behind by a build that's gone.
  await store.put('notices/read/aaaaaaaaaaa.json', Buffer.from('{}'));
  assert.equal((await call('/api/cron/cleanup', { headers: { authorization: 'Bearer test-cron' } })).status, 200);
  assert.deepEqual(await store.list('notices/read/'), [`notices/read/${first.id}.json`]);
  await admin(`/admin/${second.id}/delete`, { method: 'POST' });
  assert.equal(await count(), 0, 'gone with its build');
  assert.equal((await unread())[0], 0);
  for (const { id } of [own, first]) await admin(`/admin/${id}/delete`, { method: 'POST' });
  assert.deepEqual(await store.list('notices/read/'), []);
  assert.match(await (await admin('/admin/teams')).text(), /class="bell"/);
  assert.doesNotMatch(await (await call('/')).text(), /class="bell"/);
});

test('storage refuses to replace a file that has to be new', async () => {
  await store.put('check/new.json', Buffer.from('1'));
  assert.equal(await store.put('check/new.json', Buffer.from('2'), { ifNew: true }), false);
  await store.delete('check/new.json');
  assert.equal(await store.put('check/new.json', Buffer.from('2'), { ifNew: true }), true);
  await store.delete('check/new.json');

  const seen = [];
  const fake = http.createServer((req, res) => {
    seen.push([req.method, req.headers['if-none-match']]);
    res.writeHead(412).end();
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const online = createR2Store({ endpoint: `http://127.0.0.1:${fake.address().port}`, bucket: 'b', accessKeyId: 'a', secretAccessKey: 's' });
  assert.equal(await online.put('x', Buffer.from('1'), { ifNew: true }), false);
  fake.close();
  assert.deepEqual(seen, [['PUT', '*']]);
});

test('files made to keep the reader busy are refused', async () => {
  const reference = { type: 1, data: 0x7f010000, string: null };
  const vector = { name: 'vector', attrs: new Map(), children: [{ name: 'path', attrs: new Map([[0x01010404, { type: 3, data: 0, string: 'loop.xml' }]]), children: [] }] };
  const loop = { name: 'selector', attrs: new Map(), children: [{ name: 'item', attrs: new Map([[0x010101a5, { type: 3, data: 0, string: 'loop.xml' }]]), children: [] }] };
  const layer = (name) => ({ name, attrs: new Map(), children: [vector] });
  const icon = [{ name: 'adaptive-icon', attrs: new Map(), children: [layer('background'), layer('foreground')] }];
  const tools = { readXml: () => [loop], isBitmap: () => false, resolve: (v) => [v] };
  await assert.rejects(drawIcon({ read: async () => Buffer.from('x') }, icon, null, tools), /nested colours/);
  assert.throws(() => resolve(reference, readTable(circularTable())), /Too many references/);
});

/** A resource table in which one resource has 50 versions that all refer to itself. */
function circularTable() {
  const type = Buffer.alloc(20 + 64 + 4 + 16);
  type.writeUInt16LE(0x0201, 0);
  type.writeUInt16LE(84, 2);
  type.writeUInt32LE(type.length, 4);
  type[8] = 1;
  type.writeUInt32LE(1, 12); // one entry
  type.writeUInt32LE(88, 16);
  type.writeUInt16LE(8, 88);
  type[88 + 8 + 3] = 1; // a reference
  type.writeUInt32LE(0x7f010000, 88 + 12);
  const head = Buffer.alloc(12);
  head.writeUInt16LE(0x0200, 0);
  head.writeUInt16LE(12, 2);
  head.writeUInt32LE(0x7f, 8);
  const body = Buffer.concat([head, ...Array(50).fill(type)]);
  body.writeUInt32LE(body.length, 4);
  const table = Buffer.concat([Buffer.alloc(12), body]);
  table.writeUInt16LE(0x0002, 0);
  table.writeUInt16LE(12, 2);
  table.writeUInt32LE(table.length, 4);
  return table;
}

test('visitors see the public pages but no builds', async () => {
  const { id } = await (await upload('app.apk')).json();
  for (const path of ['/', '/about', '/docs', '/contact', '/privacy', '/terms']) {
    const res = await call(path);
    assert.equal(res.status, 200, path);
    const text = await res.text();
    assert.ok(!text.includes(id) && !text.includes('Trail &amp; Log'), path);
    for (const [, href] of text.matchAll(/href="(\/[^"#]*)/g)) assert.ok((await call(href)).status < 400, `${path} links to ${href}`);
  }
  await admin(`/admin/${id}/delete`, { method: 'POST' });
});

test('every page can be light or dark', async () => {
  const pages = { '/': call, '/docs': call, '/b/missing': call, '/admin': call, '/admin/teams': admin };
  for (const [path, send] of Object.entries(pages)) {
    const text = await (await send(path)).text();
    assert.match(text, /<script src="\/theme\.js"><\/script>\n<link rel="stylesheet"/, `${path} picks its theme before it is drawn`);
    assert.match(text, /<button class="theme"/, path);
  }
  const css = await (await call('/style.css')).text();
  const names = (block) => [...block.matchAll(/--([\w-]+):/g)].map((m) => m[1]);
  const [light, dark] = [css.match(/:root \{[^}]*\}/)[0], css.match(/\[data-theme=dark\] \{[^}]*\}/)[0]].map(names);
  assert.deepEqual(light.filter((name) => !dark.includes(name)), ['blue', 'blue-dark', 'indigo'], 'only colours behind white text stay the same');
  for (const file of ['/theme.js', '/chevron-dark.svg']) assert.equal((await call(file)).status, 200, file);
});

test('blocks form posts from other websites', async () => {
  const res = await admin('/logout', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(res.status, 403);
});

test('refuses files that are not builds, or too large, and leaves nothing behind', async () => {
  const bad = await upload('bad.apk', Buffer.from('not a zip'));
  assert.equal(bad.status, 422);
  assert.match((await bad.json()).error, /isn’t a valid APK or IPA/);
  const big = await admin('/api/uploads', sendJson({ filename: 'big.apk', size: 25 * 1024 * 1024 + 1 }));
  assert.match((await big.json()).error, /over the 25 MB limit/);
  const partial = await upload('app.apk', undefined, 9999);
  assert.match((await partial.json()).error, /didn’t arrive/);
  const { id } = await (await admin('/api/uploads', sendJson({ filename: 'a.apk', size: 5 }))).json();
  assert.equal((await admin(`/api/uploads/${id}`, { method: 'DELETE' })).status, 204);
  assert.deepEqual(await leftovers(), []);
});

test('uploads, shares and downloads an APK', async () => {
  const { id, link } = await (await upload('app.apk')).json();
  assert.equal(link, `https://builds.example.com/b/${id}`);
  const html = await (await call(`/b/${id}`)).text();
  assert.match(html, /Trail &amp; Log/);
  const file = await get(`/b/${id}/download`);
  assert.equal(file.headers.get('content-type'), 'application/vnd.android.package-archive');
  // With remote storage the name is requested in the signed link, which simulators may ignore.
  const named = r2 ? (await call(`/b/${id}/download`)).headers.get('location') : file.headers.get('content-disposition');
  assert.match(named, /Trail-Log-2\.4\.1\.apk/);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), fs.readFileSync(fixture('app.apk')));
  await (await call(`/b/${id}/download`, { headers: { range: 'bytes=100-199' } })).arrayBuffer();
  assert.match(await (await admin('/admin')).text(), r2 ? /class="count">2</ : /class="count">1</); // the name check above asked once more
  assert.equal((await call(`/b/${id}/icon`)).headers.get('content-type'), 'image/svg+xml');

  assert.equal((await admin(`/admin/${id}/delete`, { method: 'POST' })).status, 302);
  assert.equal((await call(`/b/${id}/download`)).status, 404);
  assert.deepEqual(await leftovers(), []);
});

test('a password locks every part of a build, and iOS can still install once unlocked', async () => {
  const { id } = await (await upload('app.ipa')).json();
  await admin(`/admin/${id}`, post({ password: 'sesame', notes: '<script>alert(1)</script>' }));
  for (const part of ['', '/download', '/icon', '/manifest.plist', '/qr.svg', '/download?t=1.x']) {
    assert.equal((await call(`/b/${id}${part}`)).status, 401, part);
  }
  assert.equal((await call(`/b/${id}/unlock`, post({ password: 'nope' }))).status, 401);
  const unlocked = cookieOf(await call(`/b/${id}/unlock`, post({ password: 'sesame' })));
  const html = await (await call(`/b/${id}`, { headers: { cookie: unlocked } })).text();
  assert.doesNotMatch(html, /<script>alert/);

  // The system installer follows these links with no cookies.
  const install = html.match(/href="itms-services:\/\/\?action=download-manifest&amp;url=([^"]+)"/)[1];
  const manifestUrl = decodeURIComponent(install);
  assert.ok(manifestUrl.startsWith('https://builds.example.com/'));
  const local = (url) => url.replace('https://builds.example.com', '');
  const manifest = plist.parse(await (await call(local(manifestUrl))).text());
  const { assets, metadata } = manifest.items[0];
  assert.equal(metadata['bundle-identifier'], 'com.example.traillog');
  const ipa = await get(local(assets[0].url));
  assert.deepEqual(Buffer.from(await ipa.arrayBuffer()), fs.readFileSync(fixture('app.ipa')));

  await admin(`/admin/${id}`, post({ password: 'changed' }));
  assert.equal((await call(local(assets[0].url))).status, 401, 'changing the password revokes old links');
});

test('notes, expiry and password can be set before the link exists', async () => {
  const { id } = await (await upload('app.apk', undefined, undefined, { notes: ' Try the <new> map ', expires: '3', password: 'sesame' })).json();
  assert.equal((await call(`/b/${id}`)).status, 401, 'locked from the start');
  const unlocked = cookieOf(await call(`/b/${id}/unlock`, post({ password: 'sesame' })));
  assert.match(await (await call(`/b/${id}`, { headers: { cookie: unlocked } })).text(), />Try the &lt;new&gt; map</);
  const saved = JSON.parse((await store.get(`meta/${id}.json`)).body);
  assert.ok(Math.abs(saved.expires_at - Date.now() - 3 * 24 * 60 * 60 * 1000) < 60_000);
  assert.ok(!JSON.stringify(saved).includes('sesame'));
  await admin(`/admin/${id}/delete`, { method: 'POST' });
});

test('link passwords can have up to 8 characters', async () => {
  const long = await upload('app.apk', undefined, undefined, { password: 'x'.repeat(9) });
  assert.equal(long.status, 422);
  assert.match((await long.json()).error, /up to 8 characters/);
  const { id } = await (await upload('app.apk', undefined, undefined, { password: 'x'.repeat(8) })).json();
  assert.equal((await call(`/b/${id}/unlock`, post({ password: 'x'.repeat(8) }))).status, 302);
  assert.equal((await admin(`/admin/${id}`, post({ password: 'y'.repeat(9) }))).status, 422);
  assert.equal((await call(`/b/${id}/unlock`, post({ password: 'x'.repeat(8) }))).status, 302, 'the old password still works');

  // The limit used to be 20, and those links still open.
  const { hashPassword } = await import('../lib/auth.js');
  const saved = JSON.parse((await store.get(`meta/${id}.json`)).body);
  await store.put(`meta/${id}.json`, Buffer.from(JSON.stringify({ ...saved, password_hash: hashPassword('z'.repeat(20)) })));
  assert.equal((await call(`/b/${id}/unlock`, post({ password: 'z'.repeat(20) }))).status, 302);
  await admin(`/admin/${id}/delete`, { method: 'POST' });
});

test('the install page shows app details, also for builds saved without them', async () => {
  const { id } = await (await upload('app.apk')).json();
  const key = `meta/${id}.json`;
  const { details, ...old } = JSON.parse((await store.get(key)).body);
  assert.equal(details.target_os, '35');
  await store.put(key, Buffer.from(JSON.stringify(old)));
  const page = await (await call(`/b/${id}`)).text();
  assert.match(page, /Target Android version<\/dt><dd>Android 15</);
  assert.match(page, /Expires in 13d 23h/);
  assert.deepEqual(JSON.parse((await store.get(key)).body).details, details);
  await admin(`/admin/${id}/delete`, { method: 'POST' });
});

test('the dashboard shows status and counts only visitors’ page views', async () => {
  const page = async () => (await admin('/admin')).text();
  const NAMES = ['Total builds', 'Active builds', 'Expired builds', 'Downloads'];
  const trends = async () => {
    const text = await page();
    return NAMES.map((name) => text.match(new RegExp(`aria-label="${name}, last 14 days: ([^"]*)"`))?.[1].split(', ').map(Number) ?? Array(14).fill(0));
  };
  const expired = async () => Number((await page()).match(/data-filter="expired"(?:(?!<\/button>)[\s\S])*Expired <span>(\d+)</)?.[1] ?? 0);
  const before = await trends(); // builds from earlier tests
  before.expired = await expired();
  /** Checks how much today's numbers went up. The days before must be the same. */
  const wentUp = async (...by) => {
    const now = await trends();
    assert.deepEqual(now.map((days, i) => days.at(-1) - before[i].at(-1)), by);
    assert.deepEqual(now.map((days) => days.slice(0, -1)), before.map((days) => days.slice(0, -1)));
  };
  const { id } = await (await upload('app.apk', undefined, undefined, { expires: '1' })).json();
  await call(`/b/${id}`);
  await call(`/b/${id}`);
  await admin(`/b/${id}`);
  assert.equal(JSON.parse((await store.get(`meta/${id}.json`)).body).views, 2);
  assert.equal(JSON.parse((await store.get(`meta/${id}.json`)).body).views_on[Math.floor(Date.now() / 86400000)], 2);
  await wentUp(1, 1, 0, 0);
  assert.doesNotMatch(await page(), /Page views/);
  assert.match(await (await admin(`/admin/${id}`)).text(), /aria-label="Page views, last 14 days: (0, ){13}2"/);
  assert.equal(await expired(), before.expired);
  await get(`/b/${id}/download`);
  await wentUp(1, 1, 0, 1);
  assert.match(await page(), />Expires soon</);
  assert.match(await page(), /<tr data-platform="android" /);
  assert.match(await page(), /data-filter="android"/);
  assert.match(await page(), /class="left">23h</);
  await admin(`/admin/${id}`, post({ expires: '' }));
  assert.match(await page(), />Active</);
  await admin(`/admin/${id}`, post({ expires: '0.00000001' }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.match(await page(), />Expired</);
  assert.equal(await expired(), before.expired + 1);
  await wentUp(1, 0, 1, 1);
  await admin(`/admin/${id}/delete`, { method: 'POST' });
});

test('the admin can label builds, and only the admin sees the label', async () => {
  const share = async (settings, send) => (await (await upload('app.apk', undefined, undefined, settings, send)).json()).id;
  const dashboard = async () => (await admin('/admin')).text();
  const shown = async () => [...(await dashboard()).split('<tbody>')[1].matchAll(/class="kind (bug|feature|improvement)"/g)].map((m) => m[1]);
  assert.match(await dashboard(), /name="type" value="bug"/);
  assert.doesNotMatch(await (await call('/')).text(), /name="type"/, 'visitors can’t choose');

  const id = await share({ type: 'bug' });
  assert.match(await dashboard(), /Trail &amp; Log<\/a><span class="bundle">com\.example\.traillog<\/span><span class="by"[\s\S]*?Admin<\/span><\/span><div class="labels"><span class="kind bug">/);
  assert.doesNotMatch(await (await call(`/b/${id}`)).text(), /class="kind/, 'testers don’t see it');
  assert.match(await (await admin(`/admin/${id}`)).text(), /value="bug" checked/);
  await admin(`/admin/${id}`, post({ type: 'improvement', expires: 'keep' }));
  assert.deepEqual(await shown(), ['improvement']);
  await admin(`/admin/${id}`, post({ type: '', expires: 'keep' }));
  assert.deepEqual(await shown(), []);

  // The admin's own label takes the place of a type, and is kept only while it's chosen.
  const tags = async () => [...(await dashboard()).matchAll(/class="kind custom" title="([^"]*)"/g)].map((m) => m[1]);
  await admin(`/admin/${id}`, post({ type: 'custom', tag: '  Hot  <fix> ', expires: 'keep' }));
  assert.deepEqual([await tags(), await shown()], [['Hot &lt;fix&gt;'], []]);
  assert.match(await dashboard(), /<option value="tag:hot &lt;fix&gt;">Hot &lt;fix&gt;<\/option>/);
  assert.match(await dashboard(), /data-type="" data-tag="hot &lt;fix&gt;"/);
  assert.doesNotMatch(await (await call(`/b/${id}`)).text(), /Hot/, 'testers don’t see it');
  assert.match(await (await admin(`/admin/${id}`)).text(), /value="custom" data-shows="custom-tag" checked[\s\S]*name="tag"[^>]*value="Hot &lt;fix&gt;"/);
  await admin(`/admin/${id}`, post({ type: 'bug', tag: 'Hotfix', expires: 'keep' }));
  assert.deepEqual([await tags(), await shown()], [[], ['bug']]);
  await admin(`/admin/${id}`, post({ type: 'custom', tag: ' ', expires: 'keep' }));
  assert.deepEqual([await tags(), await shown()], [[], []]);
  const tagged = await share({ type: 'custom', tag: 'x'.repeat(99) });
  assert.deepEqual(await tags(), ['x'.repeat(30)]);
  await admin(`/admin/${tagged}/delete`, { method: 'POST' });

  // A client's name is kept only while the switch is on.
  const clients = async () => [...(await dashboard()).matchAll(/title="Client: ([^"]*)"/g)].map((m) => m[1]);
  await admin(`/admin/${id}`, post({ type: 'bug', for_client: '1', client: '  Acme  <Inc> ', expires: 'keep' }));
  assert.deepEqual(await clients(), ['Acme &lt;Inc&gt;']);
  assert.deepEqual(await shown(), ['bug']);
  assert.doesNotMatch(await (await call(`/b/${id}`)).text(), /Acme/, 'testers don’t see it');
  assert.match(await (await admin(`/admin/${id}`)).text(), /name="client"[^>]*value="Acme &lt;Inc&gt;"/);
  await admin(`/admin/${id}`, post({ client: 'Acme', expires: 'keep' }));
  assert.deepEqual(await clients(), []);
  await admin(`/admin/${id}`, post({ for_client: '1', client: ' ', expires: 'keep' }));
  assert.deepEqual(await clients(), []);
  const forClient = await share({ for_client: '1', client: 'Beta Ltd' });
  assert.deepEqual(await clients(), ['Beta Ltd']);

  // The label menu lists what's in use, once each.
  await admin(`/admin/${id}`, post({ type: 'bug', for_client: '1', client: 'beta ltd', expires: 'keep' }));
  const list = await dashboard();
  const menu = list.match(/<select id="label-filter"[\s\S]*?<\/select>/)[0];
  assert.deepEqual([...menu.matchAll(/value="([^"]*)"/g)].map((m) => m[1]), ['', 'type:bug', 'client:beta ltd']);
  assert.match(list, /data-type="bug" data-tag="" data-client="beta ltd" data-created="\d+" data-ends="\d+" data-downloads="0"/);
  assert.ok(list.includes(`data-qr="/b/${id}/qr.svg" data-link="https://builds.example.com/b/${id}"`));
  await admin(`/admin/${id}`, post({ expires: 'keep' }));

  const others = [forClient, await share({ for_client: '1', client: 'Visitor Co' }, call), await share({ type: 'constructor' }), await share({ type: ['bug'] }), await share({ type: 'feature' }, call)];
  assert.equal((await admin('/admin')).status, 200);
  assert.ok(!(await shown()).includes('feature'), 'a visitor’s label is ignored');
  assert.deepEqual(await clients(), ['Beta Ltd']);
  for (const each of [id, ...others]) await admin(`/admin/${each}/delete`, { method: 'POST' });
});

test('an app’s permanent link opens the newest build the admin uploaded', async () => {
  const share = async (settings, send, file = 'app.apk') => (await (await upload(file, undefined, undefined, settings, send)).json()).id;
  const text = async (url, send = admin) => (await send(url)).text();
  const older = await share({ expires: '' });
  const [, app] = (await text(`/admin/${older}`)).match(/href="\/admin\/apps\/([\w-]{11})">version history</);
  assert.doesNotMatch(await text('/admin'), /\/admin\/apps\//, 'one build needs no history');
  const opens = async () => (await call(`/a/${app}`)).headers.get('location');
  assert.equal(await opens(), `/b/${older}`);
  assert.equal((await call(`/a/${app}`)).headers.get('cache-control'), 'no-store');

  const newer = await share({ password: 'maps' });
  assert.equal(await opens(), `/b/${newer}`);
  assert.equal((await call(await opens())).status, 401, 'its password still applies');
  const planted = await share({}, call);
  assert.equal(await opens(), `/b/${newer}`, 'a visitor can’t replace the app');
  const ios = await share({}, admin, 'app.ipa');
  assert.equal(await opens(), `/b/${newer}`, 'iOS builds have their own link');

  const page = await text(`/admin/apps/${app}`);
  assert.ok(page.includes(`value="https://builds.example.com/a/${app}"`));
  assert.deepEqual([...page.matchAll(/name="id" value="([^"]+)"/g)].map((m) => m[1]), [planted, newer, older]);
  assert.equal(page.match(/>Latest<\/b>/g).length, 1);
  assert.match(page, />Visitor<\/b>/);
  assert.match(await text('/admin'), / 3 versions</);
  assert.match(await text(`/admin/${newer}`), new RegExp(`/admin/apps/${app}"`));
  assert.equal((await call(`/admin/apps/${app}`)).headers.get('location'), '/login', 'visitors can’t see the history');
  // The list counts only uploads of the same version and build number.
  const file = `meta/${older}.json`;
  const saved = JSON.parse((await store.get(file)).body);
  const as = (change) => store.put(file, Buffer.from(JSON.stringify({ ...saved, ...change })));
  for (const change of [{ build_number: '242' }, { version: '2.4.2' }]) {
    await as(change);
    const list = await text('/admin');
    assert.match(list, / 2 versions</);
    assert.doesNotMatch(list, / 3 versions</);
    assert.ok(!list.includes(`?same=${older}`), 'the only one of its version');
    const shown = await text(`/admin/apps/${app}?same=${newer}`);
    assert.deepEqual([...shown.matchAll(/name="id" value="([^"]+)"/g)].map((m) => m[1]), [planted, newer]);
    assert.match(shown, /Uploads of 2\.4\.1 \(241\)/);
    assert.equal((await text(`/admin/apps/${app}`)).match(/name="id"/g).length, 3, 'the whole history has them all');
  }
  await as({});
  for (const id of [older, newer]) assert.ok(!(await text(`/b/${id}`)).includes(app), 'one build’s page doesn’t give the app’s link away');
  assert.match(await text(`/a/${app}/qr.svg`, call), /<svg/);

  await admin(`/admin/${newer}`, post({ expires: '0.00000001' }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await opens(), `/b/${older}`, 'expired builds are skipped');
  const removed = await admin('/admin/delete', post({ app, only: older }));
  assert.equal(removed.headers.get('location'), `/admin/apps/${app}?deleted=1`);
  for (const id of [newer, planted, ios]) await admin(`/admin/${id}/delete`, { method: 'POST' });
  const empty = await call(`/a/${app}`);
  assert.equal(empty.status, 404);
  assert.match(await empty.text(), /No version available/);
  assert.match(await text(`/admin/apps/${app}`), /No versions right now/);
  const again = await share({});
  assert.equal(await opens(), `/b/${again}`, 'the same link works again after the next upload');
  await admin(`/admin/${again}/delete`, { method: 'POST' });
  for (const wrong of ['/a/aaaaaaaaaaa', '/a/aaaaaaaaaaa/qr.svg', '/a/..%2Fsecret', '/admin/apps/aaaaaaaaaaa']) assert.equal((await admin(wrong)).status, 404, wrong);
});

test('repeat uploads of the same version are numbered', async () => {
  const share = async (name = 'app.apk') => (await (await upload(name)).json()).id;
  const shown = async () => Object.fromEntries([...(await (await admin('/admin')).text()).matchAll(/value="([\w-]{11})" data-name="[^"]*?(?:, (Upload \d+))?"/g)].map((m) => [m[1], m[2]]));
  for (const id of Object.keys(await shown())) await admin(`/admin/${id}/delete`, { method: 'POST' }); // left by earlier tests
  const first = await share();
  assert.match(await (await admin('/admin')).text(), /data-filter="ios"[^>]* disabled [^>]*>(?:(?!<span>|<\/button>)[\s\S])*iOS<\/button>/, 'no iOS builds, so its chip is off and has no count');
  const other = await share('app.ipa');
  assert.match(await (await admin('/admin')).text(), /data-filter="ios" aria-pressed="false">(?:(?!<\/button>)[\s\S])*iOS <span>1<\/span>/);
  assert.deepEqual(await shown(), { [first]: undefined, [other]: undefined }, 'one upload of each needs no number');
  const second = await share();
  const third = await share();
  assert.deepEqual(await shown(), { [first]: 'Upload 1', [other]: undefined, [second]: 'Upload 2', [third]: 'Upload 3' });
  assert.match(await (await admin('/admin')).text(), /2\.4\.1 \(241\) <b class="place upload"[^>]*>Upload 3<\/b>/);

  // Numbers don't move when another upload is deleted.
  await admin(`/admin/${second}/delete`, { method: 'POST' });
  const fourth = await share();
  assert.deepEqual(await shown(), { [first]: 'Upload 1', [other]: undefined, [third]: 'Upload 3', [fourth]: 'Upload 4' });

  // Builds saved before there were numbers are counted by age.
  for (const id of [first, third, fourth]) {
    const { upload_number: _, ...old } = JSON.parse((await store.get(`meta/${id}.json`)).body);
    await store.put(`meta/${id}.json`, Buffer.from(JSON.stringify(old)));
  }
  assert.deepEqual(await shown(), { [first]: 'Upload 1', [other]: undefined, [third]: 'Upload 2', [fourth]: 'Upload 3' });
  for (const id of [first, other, third, fourth]) await admin(`/admin/${id}/delete`, { method: 'POST' });
});

test('the admin can delete one build or several at once', async () => {
  const add = async () => (await (await upload('app.apk')).json()).id;
  const [a, b, c, d] = [await add(), await add(), await add(), await add()];
  const remove = (fields, send = admin) => send('/admin/delete', { method: 'POST', body: new URLSearchParams(fields) });
  const exists = async (id) => (await admin(`/admin/${id}`)).status === 200;
  assert.equal((await remove([['id', a]], call)).headers.get('location'), '/login');
  assert.ok(await exists(a), 'visitors can’t delete');
  assert.equal((await remove([['id', b], ['only', a]])).headers.get('location'), '/admin?deleted=1');
  assert.deepEqual(await Promise.all([a, b].map(exists)), [false, true], 'a row’s button leaves ticked rows alone');
  assert.equal((await remove([['id', b], ['id', c], ['id', b], ['id', '../secret'], ['id', a]])).headers.get('location'), '/admin?deleted=2');
  assert.deepEqual(await Promise.all([b, c, d].map(exists)), [false, false, true]);
  assert.equal((await remove([])).headers.get('location'), '/admin?deleted=0');
  assert.match(await (await admin('/admin?deleted=2')).text(), /2 builds deleted/);
  await remove([['only', d]]);

  const dashboard = async () => (await admin('/admin')).text();
  assert.doesNotMatch(await dashboard(), /class="cleanup"/, 'nothing has expired');
  const [old, renewed, active] = [await add(), await add(), await add()];
  for (const id of [old, renewed]) await admin(`/admin/${id}`, post({ expires: '0.00000001' }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  const banner = (await dashboard()).match(/<form class="cleanup"[\s\S]*?<\/form>/)[0];
  assert.match(banner, /2 expired builds are using/);
  const ids = [...banner.matchAll(/name="id" value="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.sort(), [old, renewed].sort());
  await admin(`/admin/${renewed}`, post({ expires: '1' })); // in another tab
  assert.equal((await remove([['expired', '1'], ...ids.map((id) => ['id', id])])).headers.get('location'), '/admin?deleted=1');
  assert.deepEqual(await Promise.all([old, renewed, active].map(exists)), [false, true, true]);
  await remove([['id', renewed], ['id', active]]);
});

test('addresses are found in a .csv file, whichever way it was saved', () => {
  const csv = '\uFEFFName,Email\r\n"Lee, Ann",Ann@Example.com\r\nBob,bob@example.com\r\n\r\n,,\r\nCat,cat@example\r\nDan,\r\nAnn again,ann@example.com';
  const expected = { found: ['ann@example.com', 'bob@example.com'], skipped: ['Cat,cat@example', 'Dan,'] };
  assert.deepEqual(findAddresses(decode(new TextEncoder().encode(csv).buffer)), expected);
  assert.deepEqual(findAddresses(decode(new Uint8Array(Buffer.from(csv, 'utf16le')).buffer)), expected, 'UTF-16 from Excel');
  assert.deepEqual(findAddresses('ann@example.com;QA\nBob <bob@example.com>\to’x'), { found: ['ann@example.com', 'bob@example.com'], skipped: [] });
  assert.deepEqual(findAddresses('Name,Email\n'), { found: [], skipped: [] });
});

test('new links are emailed to the teams the admin chooses', async () => {
  const change = (path, fields, send = admin) => send(`/admin/teams${path}`, post(fields));
  const finish = async (res) => (await res).json();
  const ids = [];
  const share = async (settings, send) => {
    const result = await finish(upload('app.apk', undefined, undefined, settings, send));
    ids.push(result.id);
    return result;
  };
  const sentTo = () => mail.messages.splice(0).map((m) => m.to.join()).sort();
  const plain = (message) => message.text.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  const create = async (name) => (await change('', { name })).headers.get('location').split('#')[1];

  // Only the admin can see or change teams.
  assert.equal((await call('/admin/teams')).headers.get('location'), '/login');
  assert.equal((await change('', { name: 'Strangers' }, call)).headers.get('location'), '/login');
  assert.equal((await share({})).emailed, undefined, 'there are no teams yet');
  const qa = await create(' QA  <team> ');
  const dev = await create('Developers');
  assert.equal((await change(`/${qa}`, { emails: 'x@example.com' }, call)).headers.get('location'), '/login');
  assert.equal((await change('', { name: 'qa <TEAM>' })).status, 422, 'names are unique');
  assert.equal((await change('', { name: ' ' })).status, 422);
  assert.doesNotMatch(await (await admin('/admin')).text(), /name="teams"/, 'empty teams aren’t offered');

  const wrong = await change(`/${qa}`, { emails: 'ann@example.com, nope' });
  assert.equal(wrong.status, 422);
  assert.match(await wrong.text(), /value="ann@example\.com, nope"[\s\S]*“nope” isn’t a complete/);
  await change(`/${qa}`, { emails: 'Ann@example.com, bob@example.com ann@example.com' });
  await change(`/${dev}`, { emails: 'ann@example.com\r\ncat@example.com' }); // as from a .csv file
  assert.match(await (await change(`/${dev}`, { emails: 'dan@example.com\r\nnope' })).text(), /value="dan@example\.com, nope"/);
  assert.match(await (await admin('/admin')).text(), /name="teams" value="[\w-]{11}" checked> QA &lt;team&gt; <span>2</);
  assert.doesNotMatch(await (await call('/')).text(), /name="teams"|Developers/, 'visitors don’t see teams');

  // A wrong address can be corrected where it is.
  const correct = (address, to, send) => change(`/${dev}/change`, { action: 'edit', address, to }, send);
  const listed = async () => [...(await (await admin('/admin/teams')).text()).split('<h2>Developers</h2>')[1].matchAll(/<li>(?:<label[^>]*><input[^>]*> )?<span>([^<]*)<\/span>/g)].map((m) => m[1]);
  assert.equal((await correct('ann@example.com', ' Anna@example.com ')).status, 302);
  assert.deepEqual(await listed(), ['anna@example.com', 'cat@example.com']);
  assert.match(await (await correct('anna@example.com', 'anna@')).text(), /value="anna@"[\s\S]*“anna@” isn’t a complete/);
  assert.match(await (await correct('anna@example.com', 'cat@example.com')).text(), /cat@example\.com is already in this team/);
  assert.equal((await correct('gone@example.com', 'x@example.com')).status, 422);
  assert.equal((await correct('anna@example.com', 'x@example.com', call)).headers.get('location'), '/login');
  await correct('anna@example.com', 'ann@example.com');
  assert.deepEqual(await listed(), ['ann@example.com', 'cat@example.com']);

  // Several can be removed at once.
  await change(`/${dev}`, { emails: 'dan@example.com, eve@example.com, fay@example.com' });
  const removal = (addresses, send) => change(`/${dev}/change`, [['action', 'remove'], ...addresses.map((address) => ['address', address])], send);
  assert.equal((await removal(['dan@example.com'], call)).headers.get('location'), '/login');
  await removal([]);
  assert.equal((await listed()).length, 5);
  await removal(['dan@example.com', 'fay@example.com', 'gone@example.com']);
  assert.deepEqual(await listed(), ['ann@example.com', 'cat@example.com', 'eve@example.com']);
  await removal(['eve@example.com']);

  assert.match(await (await admin('/admin/teams')).text(), /<h2>Developers<\/h2><span class="tag">2 people<\/span>/);

  // Renaming keeps the addresses.
  const rename = (id, name, send) => change(`/${id}/rename`, { name }, send);
  assert.equal((await rename(dev, 'Hacked', call)).headers.get('location'), '/login');
  assert.equal((await rename(dev, 'Dev Team')).status, 302);
  assert.match(await (await admin('/admin/teams')).text(), /<h2>Dev Team<\/h2>[\s\S]*cat@example\.com/);
  const taken = await rename(dev, 'QA <team>');
  assert.equal(taken.status, 422);
  assert.match(await taken.text(), /value="QA &lt;team&gt;"[\s\S]*already a team called QA/);
  assert.equal((await rename(dev, 'DEV team')).status, 302, 'its own name can change case');
  assert.equal((await rename(dev, 'Developers')).status, 302);

  // The chosen teams get it; people in two teams get it once.
  const sent = await share({ teams: [qa], password: 'maps1', notes: 'Try <b>maps</b>' });
  assert.equal(sent.emailed, 2);
  for (const message of mail.messages) {
    assert.match(message.text, /^Subject: Trail & Log 2\.4\.1 \(241\) is ready to install/m);
    const body = plain(message);
    assert.ok(body.includes(`https://builds.example.com/b/${sent.id}`));
    assert.ok(body.includes('This build is locked') && !body.includes('maps1'), 'the password isn’t sent');
    assert.ok(body.includes('Try &lt;b&gt;maps&lt;/b&gt;'));
    assert.match(body, /src="cid:qr@beansshare"/);
    assert.match(message.text, /Content-Type: image\/png[\s\S]*Content-Id: <qr@beansshare>/i, 'the QR code is attached');
  }
  assert.deepEqual(sentTo(), ['ann@example.com', 'bob@example.com']);
  assert.equal((await share({ teams: [qa, dev] })).emailed, 3);
  assert.deepEqual(sentTo(), ['ann@example.com', 'bob@example.com', 'cat@example.com']);
  assert.equal((await share({ teams: [] })).emailed, undefined);
  assert.deepEqual(sentTo(), []);

  // Visitors can't choose teams, and their links are sent only if the admin turns that on.
  await share({ teams: [qa] }, call);
  assert.deepEqual(sentTo(), []);
  await change('/visitors', { visitors: '1' });
  assert.ok(!('emailed' in (await share({ teams: [] }, call))));
  assert.equal(sentTo().length, 3);

  // A tester who is also in a team gets both emails. The second has its own subject, so mail apps don't fold them together.
  await store.delete('settings/visitor-emails.json'); // the test of the daily limit used it up
  const both = await share({ notes: 'New maps' }, call);
  assert.equal((await call(`/api/builds/${both.id}/email`, sendJson({ key: both.emailKey, emails: ['ann@example.com'], message: 'Please try the maps' }))).status, 200);
  const [first, second] = mail.messages.filter((m) => m.to[0] === 'ann@example.com');
  assert.match(first.text, /^Subject: Trail & Log 2\.4\.1 \(241\) is ready to install/m);
  assert.doesNotMatch(second.text, /^Subject:.*ready to install/m);
  assert.ok(!plain(first).includes('Please try the maps') && plain(second).includes('Please try the maps'));
  assert.equal((await call(`/b/${both.id}`)).status, 200, 'emailing leaves the build in place');
  sentTo();
  await change('/visitors', {});

  // One bad address doesn't stop the others, and no failure stops the link.
  await change(`/${qa}/change`, { action: 'remove', address: 'bob@example.com' });
  await change(`/${qa}`, { emails: 'refused@example.com' });
  assert.equal((await share({ teams: [qa] })).emailed, 1);
  await change(`/${qa}/change`, { action: 'remove', address: 'ann@example.com' });
  assert.equal((await share({ teams: [qa] })).emailed, 0);
  assert.match(await (await change(`/${qa}/change`, { action: 'test', address: 'refused@example.com' })).text(), /refused the sender or this address/);
  sentTo();
  await change(`/${qa}/change`, { action: 'test', address: 'cat@example.com' });
  assert.deepEqual(sentTo(), [], 'tests go only to people in the team');
  await change(`/${dev}/change`, { action: 'test', address: 'cat@example.com' });
  assert.deepEqual(sentTo(), ['cat@example.com']);

  await change(`/${dev}/delete`, {});
  assert.doesNotMatch(await (await admin('/admin/teams')).text(), /Developers|cat@/);
  await change(`/${qa}/delete`, {});
  assert.equal(ids.filter(Boolean).length, ids.length);
  for (const id of ids) await admin(`/admin/${id}/delete`, { method: 'POST' });
});

test('testers can send feedback that only the admin sees', async () => {
  const { id } = await (await upload('app.apk', undefined, undefined, { password: 'maps' })).json();
  const send = (fields, headers) => call(`/b/${id}/feedback`, { ...post(fields), headers });
  assert.equal((await send({ rating: '5' })).status, 401, 'needs the link password');
  const unlocked = { cookie: cookieOf(await call(`/b/${id}/unlock`, post({ password: 'maps' }))) };
  assert.equal((await send({ rating: '6' }, unlocked)).status, 422);
  const invalid = await send({ rating: '4', email: 'nope', comment: 'Keep this' }, unlocked);
  assert.equal(invalid.status, 422);
  assert.match(await invalid.text(), />Keep this<\/textarea>/);
  assert.equal((await send({ rating: '4', email: 'tester@example.com', comment: 'Crashes on <login>' }, unlocked)).status, 302);
  assert.doesNotMatch(await (await call(`/b/${id}`, { headers: unlocked })).text(), /Crashes on/);
  const page = await (await admin(`/admin/${id}`)).text();
  assert.match(page, /4\.0 out of 5 from 1 rating/);
  assert.match(page, /Crashes on &lt;login&gt;/);
  for (let i = 0; i < 9; i++) await send({ rating: '1' }, unlocked);
  assert.equal((await send({ rating: '1' }, unlocked)).status, 429);
  await admin(`/admin/${id}/delete`, { method: 'POST' });
  assert.deepEqual(await store.list(`feedback/${id}/`), []);
});

test('expired links stop working for visitors', async () => {
  const { id } = await (await upload('app.apk')).json();
  await admin(`/admin/${id}`, post({ expires: '0.00000001' }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal((await call(`/b/${id}/download`)).status, 410);
  assert.match(await (await admin(`/admin/${id}`)).text(), /Expired on </);
  await admin(`/admin/${id}`, post({ expires: '7' }));
  const day = (days) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  assert.ok((await (await admin(`/admin/${id}`)).text()).includes(`>${day(7)}</time>`), 'shows the earlier link expiry');
  await admin(`/admin/${id}`, post({ expires: '' }));
  assert.match(await (await admin(`/admin/${id}`)).text(), new RegExp(`Will expire on <time[^>]*>${day(14)}<`));
  assert.equal((await call(`/b/${id}`)).status, 200);
});

test('new links last 3 days, or from 1 day until the build is deleted', async () => {
  const field = (text) => text.match(/<input id="expires"[^>]*min="(\d+)" max="(\d+)"[^>]*value="(\d+)"/).slice(1).map(Number);
  assert.deepEqual(field(await (await call('/')).text()), [1, 5, 3], 'visitors');
  assert.deepEqual(field(await (await admin('/admin/upload')).text()), [1, 14, 3]);
  assert.deepEqual(field(await (await admin('/admin')).text()), [1, 14, 3]);

  const { id } = await (await upload('app.apk', undefined, undefined, { expires: '10' })).json();
  const settings = async () => field(await (await admin(`/admin/${id}`)).text());
  const saved = async () => JSON.parse((await store.get(`meta/${id}.json`)).body).expires_at;
  assert.deepEqual(await settings(), [1, 14, 10]);
  const unset = (await (await upload('app.apk')).json()).id; // lasts as long as the build
  assert.deepEqual(field(await (await admin(`/admin/${unset}`)).text()), [1, 14, 14]);
  await admin(`/admin/${unset}/delete`, { method: 'POST' });
  const before = await saved();
  await admin(`/admin/${id}`, post({ notes: 'New', expires: '10', expires_was: '10' }));
  assert.equal(await saved(), before, 'saving something else doesn’t move the expiry');
  await admin(`/admin/${id}`, post({ expires: '5', expires_was: '10' }));
  assert.deepEqual(await settings(), [1, 14, 5]);

  await admin(`/admin/${id}`, post({ expires: '0.00000001' }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(await settings(), [0, 14, 0]);
  await admin(`/admin/${id}`, post({ expires: '0', expires_was: '0' }));
  assert.equal((await call(`/b/${id}`)).status, 410, 'stays expired');
  await admin(`/admin/${id}`, post({ expires: '2', expires_was: '0' }));
  assert.equal((await call(`/b/${id}`)).status, 200);
  await admin(`/admin/${id}/delete`, { method: 'POST' });
});

test('large files arrive whole, and are refused once storage is full', async () => {
  // A valid APK with 21 MB in front of it: three parts, with the zip data in the last.
  const file = Buffer.concat([Buffer.alloc(21 * 1024 * 1024, 7), fs.readFileSync(fixture('app.apk'))]);
  const fixed = shiftZip(file, 21 * 1024 * 1024);
  const { id } = await (await upload('large.apk', fixed)).json();
  const copy = Buffer.from(await (await get(`/b/${id}/download`)).arrayBuffer());
  assert.ok(copy.equals(fixed));
  const dashboard = async () => (await admin('/admin')).text();
  assert.match(await dashboard(), /<dd class="value">[\d.]+ <small>MB<\/small><\/dd>\s*<dd class="about">[\d.]+ MB left of 41 MB</);
  assert.match(await dashboard(), /class="card stat storage yellow"/);
  const started = await (await admin('/api/uploads', sendJson({ filename: 'c.apk', size: 17 * 1024 * 1024 }))).json();
  assert.match(await dashboard(), /title="Includes 17 MB for unfinished uploads"/);
  assert.match(await dashboard(), /class="card stat storage red"/);
  await admin(`/api/uploads/${started.id}`, { method: 'DELETE' });
  const full = await admin('/api/uploads', sendJson({ filename: 'b.apk', size: 20 * 1024 * 1024 }));
  assert.match((await full.json()).error, /Storage is full/);
  await admin(`/admin/${id}/delete`, { method: 'POST' });
});

/** Corrects a zip's internal offsets after data was put in front of it. */
function shiftZip(buf, by) {
  const out = Buffer.from(buf);
  const end = out.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  let at = out.readUInt32LE(end + 16) + by;
  out.writeUInt32LE(at, end + 16);
  for (let i = 0; i < out.readUInt16LE(end + 10); i++) {
    out.writeUInt32LE(out.readUInt32LE(at + 42) + by, at + 42);
    at += 46 + out.readUInt16LE(at + 28) + out.readUInt16LE(at + 30) + out.readUInt16LE(at + 32);
  }
  return out;
}

test('builds are deleted 14 days after upload', async () => {
  const { id } = await (await upload('app.apk')).json();
  const key = `meta/${id}.json`;
  const age = async (days) => {
    const build = JSON.parse((await store.get(key)).body);
    await store.put(key, Buffer.from(JSON.stringify({ ...build, created_at: Date.now() - days * 24 * 60 * 60 * 1000 })));
  };
  await age(13.9);
  assert.equal((await call(`/b/${id}`)).status, 200);
  await age(14);
  assert.equal((await call('/api/cron/cleanup')).status, 401);
  const cron = await call('/api/cron/cleanup', { headers: { authorization: 'Bearer test-cron' } });
  assert.equal(cron.status, 200);
  assert.equal((await call(`/b/${id}`)).status, 404);
  assert.equal((await leftovers()).some((k) => k.includes(id)), false);
});

test('the admin can link a build to its Basecamp tickets', async () => {
  const share = async (settings, send) => (await (await upload('app.apk', undefined, undefined, settings, send)).json()).id;
  const ticket = 'https://3.basecamp.com/123/buckets/4/todos/5';
  const pages = async (id) => Promise.all([call(`/b/${id}`), admin(`/admin/${id}`)].map(async (res) => (await res).text()));
  const buttons = async (id) => {
    const [theirs, ours] = (await pages(id)).map((text) => [...text.matchAll(/href="([^"]*)" target="_blank" rel="noopener noreferrer"><svg[\s\S]*?<\/svg> <span>([^<]*)</g)].map((m) => [m[2], m[1]]));
    assert.deepEqual(theirs, ours, 'testers and the admin see the same');
    return theirs;
  };
  const fields = (links, names = []) => ({ ticket_link: links, ticket_name: links.map((_, i) => names[i] ?? '') });
  const save = (id, links, names, more = {}) => {
    const body = new URLSearchParams({ expires: 'keep', ...more });
    for (const [key, values] of Object.entries(fields(links, names))) for (const value of values) body.append(key, value);
    return admin(`/admin/${id}`, { method: 'POST', body });
  };
  assert.doesNotMatch(await (await call('/')).text(), /name="ticket_link"/, 'visitors can’t add any');
  assert.match(await (await admin('/admin/upload')).text(), /name="ticket_link"/);

  const id = await share(fields([` ${ticket} `, '']));
  assert.deepEqual(await buttons(id), [['View ticket', ticket]]);
  await save(id, [ticket, '', '3.basecamp.com/9/cards/7?a=1&b="2"', ticket, ''], [' Login  <bug> ']);
  assert.deepEqual(await buttons(id), [['Login &lt;bug&gt;', ticket], ['Ticket 2', 'https://3.basecamp.com/9/cards/7?a=1&amp;b=%222%22']], 'one twice is kept once');
  const boxes = [...(await pages(id))[1].matchAll(/name="ticket_(?:link|name)"[^>]* value="([^"]*)"/g)].map((m) => m[1]);
  const row = (await pages(id))[1].split('class="ticket-row"')[1];
  assert.match((await pages(id))[0], /<h2>Basecamp tickets<\/h2>/);
  assert.ok(row.includes(`<a href="${ticket}" target="_blank" rel="noopener noreferrer">Login &lt;bug&gt;</a>`), 'a saved one is a link');
  assert.deepEqual(boxes, [ticket, 'Login &lt;bug&gt;', 'https://3.basecamp.com/9/cards/7?a=1&amp;b=%222%22', '', '', ''], 'ready to edit, with an empty box');

  // Testers open them, so they can only lead to Basecamp.
  const refused = ['javascript:alert(1)//basecamp.com/x', 'http://3.basecamp.com/1', 'https://evil.example/basecamp.com/1', 'https://notbasecamp.com/1', 'https://basecamp.com.evil.example/1', 'https://basecamp.com@evil.example/1', 'https://a:b@basecamp.com/1', 'https://basecamp.com', `${ticket}${'x'.repeat(500)}`, 'the login bug', `${ticket} ${ticket}/2`, `${ticket},${ticket}/2`];
  for (const wrong of refused) assert.equal((await save(id, [ticket, wrong])).status, 422, wrong);
  assert.equal((await save(id, [''], ['No link'])).status, 422);
  const many = (count) => Array.from({ length: count }, (_, i) => `${ticket}${i}`);
  assert.equal((await save(id, many(11))).status, 422);
  assert.equal((await buttons(id)).length, 2, 'the saved ones are kept');
  await save(id, many(10));
  assert.equal((await buttons(id)).length, 10);

  // They stay behind the password.
  await save(id, [ticket], [], { password: 'maps1' });
  assert.doesNotMatch((await pages(id))[0], /basecamp/i);
  await save(id, [''], [], { remove_password: '1' });
  assert.deepEqual(await buttons(id), []);

  // A visitor's are ignored.
  const theirs = await share(fields([ticket]), call);
  assert.deepEqual(await buttons(theirs), []);
  for (const each of [id, theirs]) await admin(`/admin/${each}/delete`, { method: 'POST' });
});

/** Signs in the way a browser does, as whoever `claims` says, and returns the last answer. */
async function comeBack(claims, change = (query) => query) {
  const start = await call('/auth/google');
  const to = new URL(start.headers.get('location'));
  const code = google.approve(claims, to.searchParams);
  const query = change({ code, state: to.searchParams.get('state') });
  return call(`/auth/google/callback?${new URLSearchParams(query)}`, { headers: { cookie: cookieOf(start) } });
}
async function signInAs(email, claims) {
  const res = await comeBack({ email, name: email.split('@')[0], hd: 'example.com', ...claims });
  assert.equal(res.headers.get('location'), '/admin', await res.text());
  const session = res.headers.getSetCookie().find((each) => each.startsWith('person=')).split(';')[0];
  return (url, options = {}) => call(url, { ...options, headers: { cookie: session, ...options.headers } });
}
const text = async (res) => (await res).text();
const allow = async (role, permission, on) => assert.equal((await admin('/admin/permissions', post({ role, permission, on: on ? '1' : '' }))).status, 204);
const makeRole = async (email, role) => assert.equal((await admin('/admin/people', post({ email, role }))).status, 204);

test('only verified accounts of the company can sign in with Google', async () => {
  const start = await call('/auth/google');
  const to = new URL(start.headers.get('location'));
  assert.equal(to.searchParams.get('redirect_uri'), 'https://builds.example.com/auth/google/callback');
  assert.match(start.headers.get('set-cookie'), /HttpOnly/);
  assert.match(await text(call('/login')), /href="\/auth\/google"/);

  const good = { email: 'Ann@example.com', name: 'Ann', hd: 'example.com' };
  const refused = async (res, reason) => {
    assert.equal(res.status, 403);
    assert.match(await res.text(), reason);
    assert.ok(!res.headers.getSetCookie().some((each) => each.startsWith('person=')));
  };
  await refused(await comeBack({ ...good, email: 'ann@gmail.com', hd: undefined }), /Use your @example\.com Google account/);
  await refused(await comeBack({ ...good, hd: undefined }), /Use your @example\.com/); // a personal account with a company address
  await refused(await comeBack({ ...good, email: 'ann@evil-example.com' }), /Use your @example\.com/);
  await refused(await comeBack({ ...good, email_verified: false }), /Use your @example\.com/);
  await refused(await comeBack({ ...good, aud: 'another-site' }), /couldn’t confirm/);
  await refused(await comeBack({ ...good, nonce: 'replayed' }), /couldn’t confirm/);
  await refused(await comeBack({ ...good, exp: 1 }), /couldn’t confirm/);
  await refused(await comeBack(good, (query) => ({ ...query, state: 'forged' })), /another browser/);
  await refused(await comeBack(good, (query) => ({ ...query, code: 'made-up' })), /couldn’t confirm/);
  await refused(await comeBack(good, () => ({ error: 'access_denied' })), /cancelled/);
  assert.deepEqual(await store.list('people/'), []);

  const ann = await signInAs('Ann@example.com');
  assert.match(await text(ann('/admin')), /<strong>Ann<\/strong>Member/);
  const forged = `person=${Buffer.from('boss@example.com').toString('base64url')}.99999999999999.forged`;
  assert.match(await text(call('/admin', { headers: { cookie: forged } })), /Admin sign in/, 'always, even after someone’s own sign-in there has ended');
});

test('a build shared with teams is in the bell of each member, until they open it themselves', async () => {
  const [ann, ben, cal, kim] = await Promise.all(['ann', 'ben', 'cal', 'kim'].map((name) => signInAs(`${name}@example.com`)));
  await makeRole('kim@example.com', 'developer');
  const makeTeam = async (name, members) => {
    const id = (await admin('/admin/teams', post({ name }))).headers.get('location').split('#')[1];
    await admin(`/admin/teams/${id}`, post({ emails: members.map((each) => `${each}@example.com`).join() }));
    return id;
  };
  const qa = await makeTeam('Bell QA', ['ann', 'ben', 'kim', 'nobody']);
  const field = await makeTeam('Bell Field', ['ann']);
  const others = await makeTeam('Bell Others', ['cal']);
  const list = (who) => text(who('/admin/notifications'));
  const count = async (who) => (await (await who('/admin/notifications/count')).json()).unread;
  const counts = () => Promise.all([ann, ben, cal, kim, admin].map(count));
  const made = [];
  const share = async (settings, who = kim) => {
    const { id } = await (await upload('app.apk', undefined, undefined, settings, who)).json();
    made.push(id);
    return id;
  };
  try {
    assert.deepEqual(await counts(), [0, 0, 0, 0, 0]);
    const id = await share({ teams: [qa, field] });
    assert.deepEqual(await counts(), [1, 1, 0, 0, 0], 'once for someone in two teams, and not for the uploader, other teams or the shared admin password');
    assert.match(await list(ann), new RegExp(`href="/admin/${id}"[\\s\\S]*kim shared this with Bell QA and Bell Field`));
    assert.match(await list(ben), /kim shared this with Bell QA</, 'only their own teams are named');

    // Each has their own read status.
    assert.equal((await ann(`/admin/${id}`)).status, 200);
    assert.deepEqual(await counts(), [0, 1, 0, 0, 0]);
    assert.match(await list(ann), /No unread notifications/);
    await ben(`/b/${id}`);
    assert.equal(await count(ben), 0, 'the link in the email counts too');

    // Choosing another team later tells only that team.
    await admin(`/admin/${id}`, post([['sharing', '1'], ['teams', qa], ['teams', field], ['teams', others]]));
    assert.deepEqual(await counts(), [0, 0, 1, 0, 0]);
    assert.match(await list(cal), /An admin shared this with Bell Others/);

    // It goes when they lose access, or the build is deleted.
    await admin(`/admin/teams/${others}/delete`, post({}));
    assert.match(await list(cal), /No unread notifications/);
    assert.equal(await count(cal), 0);
    const next = await share({ teams: [qa] }, admin);
    assert.deepEqual(await counts(), [1, 1, 0, 1, 0]);
    await admin(`/admin/${next}/delete`, post({}));
    assert.deepEqual(await counts(), [0, 0, 0, 0, 0]);

    // Guest uploads stay with those who may see them. Several at once all arrive.
    const guest = await share({}, call);
    assert.deepEqual(await counts(), [0, 0, 0, 1, 1]);
    assert.match(await list(kim), /Guest upload/);
    await kim(`/admin/${guest}`);
    assert.equal(await count(admin), 0, 'read once for everyone');
    await Promise.all([1, 2, 3].map(() => share({ teams: [qa] })));
    assert.equal(await count(ann), 3);

    // Someone who's removed leaves nothing behind.
    const before = (await store.list('inbox/')).length;
    await admin('/admin/people/remove', post({ email: 'ben@example.com' }));
    assert.equal((await store.list('inbox/')).length, before - 1);
  } finally {
    for (const id of made) await admin(`/admin/${id}/delete`, post({}));
    for (const id of [qa, field]) await admin(`/admin/teams/${id}/delete`, post({}));
    for (const name of ['ann', 'cal', 'kim']) await admin('/admin/people/remove', post({ email: `${name}@example.com` }));
  }
});

test('people who are signed in get a page for their role instead of the homepage', async () => {
  const kim = await signInAs('kim@example.com');
  await makeRole('kim@example.com', 'developer');
  const at = async (who, url = '/') => (await who(url)).headers.get('location');
  try {
    assert.equal(await at(admin), '/admin/upload');
    assert.equal(await at(kim), '/admin/upload');
    const page = await text(kim('/admin/upload'));
    assert.match(page, /class="current" href="\/admin\/upload"/);
    assert.match(page, /class="uploader"[\s\S]*How to upload a build[\s\S]*Good to know/);
    assert.doesNotMatch(page, /id="(features|pricing|faq)"|How to Test/);

    // It follows what the role may do, not its name.
    await allow('developer', 'upload', false);
    assert.equal(await at(kim), '/admin/how-to-test');
    assert.equal(await at(kim, '/admin/upload'), '/admin/how-to-test');
    assert.doesNotMatch(await text(kim('/admin/how-to-test')), /Upload Build/);

    // Visitors keep the homepage, and only they have links to its sections.
    assert.match(await text(call('/')), /id="features"[\s\S]*id="pricing"/);
    for (const url of ['/admin/upload', '/admin/how-to-test']) assert.equal(await at(call, url), '/login');
    assert.match(await text(call('/docs')), /\/#pricing/);
    assert.doesNotMatch(await text(kim('/docs')), /\/#pricing/);
  } finally {
    await allow('developer', 'upload', true);
    await admin('/admin/people/remove', post({ email: 'kim@example.com' }));
  }
});

test('members see and install what’s shared with their team, without anything about testing', async () => {
  const dia = await signInAs('dia@example.com', { name: 'Dia Rao' }); // someone new starts as a Member
  const team = (await admin('/admin/teams', post({ name: 'Design' }))).headers.get('location').split('#')[1];
  await admin(`/admin/teams/${team}`, post({ emails: 'dia@example.com' }));
  const { id } = await (await upload('app.apk', undefined, undefined, { teams: [team], notes: 'New colours', ticket_link: ['https://3.basecamp.com/1/todos/2'], ticket_name: ['Fix the map'] })).json();
  const other = await (await upload('app.ipa', undefined, undefined, { teams: [] })).json();
  try {
    for (const url of ['/', '/admin/upload', '/admin/how-to-test']) assert.equal((await dia(url)).headers.get('location'), '/admin/how-to-install', url);
    const guide = await text(dia('/admin/how-to-install'));
    assert.match(guide, new RegExp(`Newest build for you[\\s\\S]*href="/admin/${id}"`));
    assert.doesNotMatch(guide, /How to Test|ticket|Upload Build/);
    const list = await text(dia('/admin'));
    assert.ok(list.includes(id) && !list.includes(other.id));
    const page = await text(dia(`/admin/${id}`));
    assert.match(page, /New colours/);
    assert.doesNotMatch(page, /Fix the map|Link settings|Delete build/);
    assert.equal((await dia(`/b/${id}/download`)).status, 200);
    for (const url of ['/admin/teams', '/admin/people', '/admin/permissions']) assert.equal((await dia(url)).status, 403, url);
    await allow('member', 'tickets', true);
    assert.match(await text(dia(`/admin/${id}`)), /Fix the map/);

    // The People page names their team, but only to those who may see teams.
    const people = async (who) => (await text(who('/admin/people'))).split('data-role-group="member"')[1];
    assert.match(await people(admin), /Dia Rao[\s\S]*<i>Design<\/i>/);
    const mia = await signInAs('mia@example.com');
    await makeRole('mia@example.com', 'manager');
    assert.match(await people(mia), /<i>Design<\/i>/);
    for (const key of ['viewTeams', 'editTeams', 'members']) await allow('manager', key, false);
    assert.doesNotMatch(await people(mia), /Design/);
  } finally {
    await allow('member', 'tickets', false);
    for (const key of ['viewTeams', 'editTeams', 'members']) await allow('manager', key, true);
    for (const each of [id, other.id]) await admin(`/admin/${each}/delete`, post({}));
    await admin(`/admin/teams/${team}/delete`, post({}));
    for (const name of ['dia', 'mia']) await admin('/admin/people/remove', post({ email: `${name}@example.com` }));
  }
});

test('testers see only the builds shared with them, and nothing they aren’t allowed to', async () => {
  const ann = await signInAs('ann@example.com');
  await makeRole('ann@example.com', 'tester');
  const team = (await admin('/admin/teams', post({ name: 'Role test' }))).headers.get('location').split('#')[1];
  await admin(`/admin/teams/${team}`, post({ emails: 'ann@example.com' }));
  const settings = { type: 'custom', tag: 'Secret label', for_client: '1', client: 'Acme', notes: 'Try the map', ticket_link: ['https://3.basecamp.com/1/todos/2'], ticket_name: ['Fix the map'], password: 'maps' };
  const { id } = await (await upload('app.apk', undefined, undefined, { ...settings, teams: [team] })).json();
  const other = await (await upload('app.ipa', undefined, undefined, { teams: [] })).json();
  try {
    const list = await text(ann('/admin'));
    assert.match(list, /<h1>My builds<\/h1>/);
    assert.ok(list.includes(id) && !list.includes(other.id));
    assert.doesNotMatch(list, /Secret label|Acme|Total builds|data-downloads|name="only"|Upload Build|Teams<|\/admin\/people/);
    assert.match(await text(admin(`/b/${id}`)), /<h2>Basecamp ticket<\/h2>[\s\S]*Fix the map[\s\S]*<h2>What’s New<\/h2>[\s\S]*Try the map/, 'the ticket comes first');
    const page = await text(ann(`/admin/${id}`));
    assert.match(page, /Try the map/);
    assert.match(page, /Fix the map/);
    assert.match(page, new RegExp(`/b/${id}/qr\\.svg`));
    assert.doesNotMatch(page, /Link settings|Delete build|Acme|id="devices"|<h2>Feedback|\d downloads/);
    assert.equal((await ann(`/b/${id}/qr.svg`)).status, 200, 'the code in their list, though the link has a password');
    assert.equal((await ann(`/b/${id}`)).status, 401, 'opening it still takes the password');

    // Typing the address of something that's hidden doesn't help.
    assert.equal((await ann(`/admin/${other.id}`)).status, 404);
    for (const [url, options] of [['/admin/teams'], ['/admin/people'], ['/admin/permissions'], ['/admin/apps/anything'],
      [`/admin/${id}`, post({ notes: 'changed' })], [`/admin/${id}/delete`, post({})], ['/admin/delete', post({ id })], ['/admin/teams', post({ name: 'Mine' })],
      ['/admin/people', post({ email: 'ann@example.com', role: 'admin' })], ['/admin/permissions', post({ role: 'tester', permission: 'all', on: '1' })], ['/admin/preview', post({ role: 'manager' })]]) {
      assert.equal((await ann(url, options)).status, 403, url);
    }
    assert.match(await text(ann('/admin')), /class="bell"/, 'for what’s shared with their teams');
    assert.equal((await upload('app.apk', undefined, undefined, {}, ann)).status, 422);
    for (const url of ['/', '/admin/upload']) assert.equal((await ann(url)).headers.get('location'), '/admin/how-to-test');
    const guide = await text(ann('/admin/how-to-test'));
    assert.match(guide, new RegExp(`Newest build for you[\\s\\S]*href="/admin/${id}"`));
    assert.ok(!guide.includes(other.id));
    assert.match(guide, /class="current" href="\/admin\/how-to-test"/);
    assert.match(guide, /Check What’s New and the linked tickets/);
    assert.doesNotMatch(guide, /class="uploader"|id="pricing"/);
    await allow('tester', 'tickets', false);
    assert.doesNotMatch(await text(ann('/admin/how-to-test')), /tickets/, 'nothing their role can’t see');
    await allow('tester', 'tickets', true);
    assert.match(await text(admin(`/admin/${id}`)), /Try the map/, 'unchanged');

    // Each switch takes effect on the next page.
    for (const [permission, shown] of [['details', /Try the map/], ['tickets', /Fix the map/], ['qr', /qr\.svg|Copy link/]]) {
      await allow('tester', permission, false);
      assert.doesNotMatch(await text(ann(`/admin/${id}`)), shown, permission);
      await allow('tester', permission, true);
      assert.match(await text(ann(`/admin/${id}`)), shown, permission);
    }
    await allow('tester', 'all', true);
    assert.ok((await text(ann('/admin'))).includes(other.id));
    await allow('tester', 'all', false);

    // Deleting covers only what's in their list.
    await allow('tester', 'delete', true);
    assert.equal((await ann('/admin/delete', post({ id: other.id }))).headers.get('location'), '/admin?deleted=0');
    assert.equal((await ann(`/admin/${other.id}/delete`, post({}))).status, 404);
    await allow('tester', 'delete', false);

    // Leaving the team takes the build off their list, and an admin can share it with a team again.
    await admin(`/admin/teams/${team}/change`, post({ address: 'ann@example.com', action: 'remove' }));
    assert.ok(!(await text(ann('/admin'))).includes(id));
    await admin(`/admin/teams/${team}`, post({ emails: 'ann@example.com' }));
    await admin(`/admin/${id}`, post({ expires: '3', sharing: '1' }));
    assert.ok(!(await text(ann('/admin'))).includes(id));
    await admin(`/admin/${id}`, post({ expires: '3', sharing: '1', teams: team }));
    assert.ok((await text(ann('/admin'))).includes(id));
  } finally {
    await admin('/admin/delete', { method: 'POST', body: new URLSearchParams([['id', id], ['id', other.id]]) });
    await admin(`/admin/teams/${team}/delete`, post({}));
  }
});

test('a build emailed to a colleague is in their list, without their address being stored', async () => {
  const ann = await signInAs('ann@example.com');
  const { id, emailKey } = await (await upload('app.apk', undefined, undefined, {}, call)).json();
  assert.equal((await call(`/api/builds/${id}/email`, sendJson({ key: emailKey, emails: ['ann@example.com', 'someone@elsewhere.org'] }))).status, 200);
  assert.ok((await text(ann('/admin'))).includes(id));
  const saved = String((await store.get(`meta/${id}.json`)).body);
  assert.doesNotMatch(saved, /ann@|elsewhere/);
  assert.equal(JSON.parse(saved).shared_with.length, 1);
  await admin(`/admin/${id}/delete`, post({}));
});

test('developers can upload and edit, and keep what the form didn’t show them', async () => {
  const dev = await signInAs('dev@example.com');
  await makeRole('dev@example.com', 'developer');
  const { id, url } = await (await upload('app.apk', undefined, undefined, { type: 'bug', ticket_link: ['https://3.basecamp.com/1/todos/2'], ticket_name: ['Fix the map'] }, dev)).json();
  assert.equal(url, `/admin/${id}`);
  const page = await text(dev(`/admin/${id}`));
  assert.match(page, /Link settings/);
  assert.match(page, /<dt>Downloads<\/dt>/);
  assert.doesNotMatch(page, /id="devices"|Countries|Delete build/);
  const list = await text(dev('/admin'));
  assert.match(list, /<h1>Builds<\/h1>/);
  assert.doesNotMatch(list, /name="only"|\/admin\/teams/);
  assert.equal((await dev(`/admin/${id}/delete`, post({}))).status, 403);
  await allow('developer', 'tickets', false);
  assert.equal((await dev(`/admin/${id}`, post({ notes: 'By Dev', expires: '3' }))).status, 302);
  await allow('developer', 'tickets', true);
  const after = await text(admin(`/admin/${id}`));
  assert.match(after, /By Dev/);
  assert.match(after, /Fix the map/);
  await admin(`/admin/${id}/delete`, post({}));
});

test('the list says who uploaded each build, and can show one person’s', async () => {
  const share = async (send, settings) => (await (await upload('app.apk', undefined, undefined, settings, send)).json()).id;
  const dev = await signInAs('dev1@example.com', { name: 'Dev <1>' });
  await makeRole('dev1@example.com', 'developer');
  const max = await signInAs('max1@example.com', { name: 'Max One' });
  await makeRole('max1@example.com', 'manager');
  const tess = await signInAs('tess@example.com');
  const team = (await admin('/admin/teams', post({ name: 'Uploader test' }))).headers.get('location').split('#')[1];
  await admin(`/admin/teams/${team}`, post({ emails: 'tess@example.com' }));
  const ids = { dev: await share(dev), max: await share(max), admin: await share(admin), visitor: await share(call, {}) };
  const names = async (send) => {
    const list = await text(send('/admin'));
    const rows = Object.fromEntries(list.split('<tr data-platform').slice(1).map((row) => [row.match(/href="\/admin\/([\w-]{11})"/)[1], [row.match(/class="by"[\s\S]*?Uploaded by<\/span> <span>([^<]*)</)?.[1], row.match(/data-by="([^"]*)"/)?.[1]]]));
    const options = Object.fromEntries([...(list.match(/id="uploader-filter"[\s\S]*?<\/select>/)?.[0] ?? '').matchAll(/<option value="([^"]*)">([^<]*)</g)].map((m) => [m[2], m[1]]));
    return { list, rows, options };
  };
  const seen = await names(max);
  assert.deepEqual(Object.entries(ids).map(([, id]) => seen.rows[id][0]), ['Dev &lt;1&gt;', 'Max One (you)', 'Admin', 'Visitor']);
  assert.equal(seen.options['Dev &lt;1&gt; (1)'], seen.rows[ids.dev][1], 'the menu finds the row');
  assert.equal(seen.options['Uploaded by me (1)'], seen.rows[ids.max][1]);
  assert.match(seen.list, /<optgroup label="Developers"><option[^>]*>Dev &lt;1&gt; \(1\)/);
  assert.doesNotMatch(seen.list, /dev1@example/, 'names only');
  const own = await names(dev);
  assert.equal(own.rows[ids.dev][0], 'Dev &lt;1&gt; (you)');
  assert.equal(own.options['Uploaded by me (1)'], own.rows[ids.dev][1]);

  // A new name shows on older builds, and the builds of someone who was removed stay.
  await dev('/admin/profile/name', post({ first_name: 'Dev', last_name: 'Two' }));
  assert.equal((await names(admin)).rows[ids.dev][0], 'Dev Two');
  await admin('/admin/people/remove', post({ email: 'dev1@example.com' }));
  assert.equal((await names(admin)).rows[ids.dev][0], 'dev1');

  const theirs = await share(max, { teams: [team] });
  const tester = await names(tess);
  assert.ok(theirs in tester.rows);
  assert.doesNotMatch(tester.list, /Max One|data-by|uploader-filter/, 'testers aren’t told');
  for (const id of [...Object.values(ids), theirs]) await admin(`/admin/${id}/delete`, post({}));
  await admin(`/admin/teams/${team}/delete`, post({}));
});

test('managers also see devices and look after the teams, but can’t delete', async () => {
  const max = await signInAs('max@example.com');
  await makeRole('max@example.com', 'manager');
  const { id } = await (await upload('app.apk')).json();
  const page = await text(max(`/admin/${id}`));
  assert.match(page, /id="devices"/);
  assert.doesNotMatch(page, /Delete build/);
  assert.equal((await max('/admin/teams')).status, 200);
  assert.equal((await max('/admin/people')).status, 200);
  assert.equal((await max('/admin/permissions')).status, 403);
  assert.equal((await max('/admin/teams/visitors', post({ visitors: '1' }))).status, 403);
  // Looking after people doesn't let them make an admin, or touch one.
  await signInAs('zoe@example.com');
  assert.equal((await max('/admin/people', post({ email: 'zoe@example.com', role: 'admin' }))).status, 422);
  assert.equal((await max('/admin/people', post({ email: 'zoe@example.com', role: 'developer' }))).status, 204);
  await makeRole('zoe@example.com', 'admin');
  assert.equal((await max('/admin/people', post({ email: 'zoe@example.com', role: 'tester' }))).status, 422);
  assert.equal((await max('/admin/people', post({ email: 'zoe@example.com', blocked: '1' }))).status, 422);
  await makeRole('zoe@example.com', 'tester');
  assert.equal((await max(`/admin/${id}/delete`, post({}))).status, 403);
  await admin(`/admin/${id}/delete`, post({}));
});

test('each part of a build’s settings and of the teams has its own switch', async () => {
  const kim = await signInAs('kim@example.com');
  await makeRole('kim@example.com', 'developer');
  const team = (await admin('/admin/teams', post({ name: 'Switch test' }))).headers.get('location').split('#')[1];
  const { id } = await (await upload('app.apk', undefined, undefined, { notes: 'First', expires: '3', type: 'bug', password: 'maps', teams: [] })).json();
  const saved = async () => JSON.parse((await store.get(`meta/${id}.json`)).body);
  const before = await saved();
  const change = { notes: 'Second', expires: '9', type: 'feature', remove_password: '1', sharing: '1', teams: team };
  const switches = { edit: ['type', 'password_hash'], expiry: ['expires_at'], notes: ['notes'], send: ['shared_teams'] };
  const only = async (key) => { for (const each of Object.keys(switches)) await allow('developer', each, each === key); };
  try {
    for (const [key, fields] of Object.entries(switches)) {
      await only(key);
      await store.put(`meta/${id}.json`, Buffer.from(JSON.stringify(before)));
      assert.equal((await kim(`/admin/${id}`, post(change))).status, 302, key);
      const after = await saved();
      const changed = Object.values(switches).flat().filter((field) => JSON.stringify(after[field]) !== JSON.stringify(before[field]));
      assert.deepEqual(changed.sort(), [...fields].sort(), key);
    }
    await only('none');
    assert.equal((await kim(`/admin/${id}`, post(change))).status, 403);
    assert.doesNotMatch(await text(kim(`/admin/${id}`)), /Link settings/);

    // Without permission to send, no team gets an upload, even if the request names one.
    const sent = await (await upload('app.apk', undefined, undefined, { teams: [team] }, kim)).json();
    assert.deepEqual(JSON.parse((await store.get(`meta/${sent.id}.json`)).body).shared_teams, []);
    await admin(`/admin/${sent.id}/delete`, post({}));

    assert.equal((await kim('/admin/teams')).status, 403);
    await allow('developer', 'viewTeams', true);
    const page = await text(kim('/admin/teams'));
    assert.match(page, /Switch test/);
    assert.doesNotMatch(page, /action="\/admin\/teams/);
    assert.equal((await kim(`/admin/teams/${team}`, post({ emails: 'a@example.com' }))).status, 403);
    assert.equal((await kim(`/admin/teams/${team}/rename`, post({ name: 'Mine' }))).status, 403);
    await allow('developer', 'members', true);
    assert.equal((await kim(`/admin/teams/${team}`, post({ emails: 'a@example.com' }))).status, 302);
    assert.equal((await kim(`/admin/teams/${team}/delete`, post({}))).status, 403);

    const guest = await (await upload('app.apk', undefined, undefined, {}, call)).json();
    const bell = async () => [(await text(kim('/admin/notifications'))).includes(guest.id), (await (await kim('/admin/notifications/count')).json()).unread];
    assert.deepEqual(await bell(), [true, 1]);
    await allow('developer', 'notices', false);
    assert.deepEqual(await bell(), [false, 0], 'only what’s shared with their teams');
    await admin(`/admin/${guest.id}/delete`, post({}));
  } finally {
    for (const key of [...Object.keys(switches), 'notices']) await allow('developer', key, true);
    for (const key of ['viewTeams', 'members']) await allow('developer', key, false);
    await admin(`/admin/${id}/delete`, post({}));
    await admin(`/admin/teams/${team}/delete`, post({}));
  }
});

/** Adds someone and returns the path of the link they choose a password with. */
async function invite(email, role, by = admin) {
  const res = await by('/admin/people/add', post({ first_name: email.split('@')[0], email, role, how: 'copy' }));
  assert.equal(res.status, 200, await res.clone().text());
  const { link } = await res.json();
  assert.match(link, /^https:\/\/builds\.example\.com\/password\//);
  return new URL(link).pathname;
}
const choose = (path, password, again = password, headers) => call(path, { ...post({ password, again }), headers });
const signedIn = (res) => {
  assert.equal(res.status, 302);
  const session = cookieOf(res);
  assert.match(session, /^person=/);
  return (url, options = {}) => call(url, { ...options, headers: { cookie: session, ...options.headers } });
};
const login = (email, password) => call('/login', post({ email, password }));

test('someone the admin adds chooses a password with a link that works once', async () => {
  const add = (fields, by = admin) => by('/admin/people/add', post({ first_name: ' Lee ', last_name: 'Van  Dam', email: 'lee@outside.org', role: 'tester', how: 'send', ...fields }));
  for (const wrong of [{ first_name: ' ' }, { email: 'lee@' }, { email: '' }, { role: 'owner' }, { role: '__proto__' }]) assert.equal((await add(wrong)).status, 422);
  assert.equal((await add({}, call)).status, 302, 'only for those allowed');

  const before = mail.messages.length;
  const answer = await (await add({ email: ' Lee@Outside.org ' })).json();
  assert.deepEqual(answer, { name: 'Lee Van Dam', sent: true }, 'the link isn’t shown when it was emailed');
  assert.equal(mail.messages.length, before + 1);
  assert.deepEqual(mail.messages.at(-1).to, ['lee@outside.org']);
  assert.equal((await add()).status, 422, 'already there');
  assert.match(await text(admin('/admin/people')), /data-status="invited"[\s\S]*Invitation pending/);
  assert.equal((await login('lee@outside.org', '')).status, 401);

  const { link } = await (await admin('/admin/people/link', post({ email: 'lee@outside.org', how: 'copy' }))).json();
  const path = new URL(link).pathname;
  assert.ok(!path.includes('lee') && !path.includes(Buffer.from('lee@outside.org').toString('base64url')), 'the address isn’t in it');
  const page = await call(path);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(await page.text(), /Welcome, Lee[\s\S]*>Create Account</);
  assert.equal((await choose(path, 'short')).status, 422);
  assert.equal((await choose(path, 'long enough', 'different')).status, 422);
  assert.equal((await choose(path, 'LEE@outside.org')).status, 422);
  assert.equal((await choose(path, 'x'.repeat(129))).status, 422);
  const lee = signedIn(await choose(path, 'long enough'));
  assert.match(await text(lee('/admin')), /My builds/);
  assert.equal((await choose(path, 'another one')).status, 404, 'used');
  assert.match(await text(call(path)), /no longer works/);
  assert.equal((await call(path.replace(/.$/, (last) => (last === 'A' ? 'B' : 'A')))).status, 404);
  for (const made of ['x', '..%2F..%2Fsettings%2Fteams', `${'a'.repeat(43)}.99999999999999.x`]) assert.equal((await call(`/password/${made}`)).status, 404);

  signedIn(await login('Lee@outside.org', 'long enough'));
  for (const [email, password] of [['lee@outside.org', 'wrong'], ['nobody@outside.org', 'long enough']]) {
    const res = await login(email, password);
    assert.equal(res.status, 401);
    assert.match(await res.text(), /That email or password isn’t right/, 'the same for both');
  }
  const saved = (await Promise.all((await store.list('people/')).map((key) => store.get(key)))).map((each) => each.body.toString()).join();
  assert.doesNotMatch(saved, /long enough/);
});

test('a forgotten password is replaced by email, which ends every other sign-in', async () => {
  const lee = signedIn(await login('lee@outside.org', 'long enough'));
  const ask = (email) => call('/password', post({ email }));
  const before = mail.messages.length;
  const [known, unknown] = [await ask('lee@outside.org'), await ask('nobody@outside.org')];
  assert.equal(await known.text(), await unknown.text(), 'doesn’t tell who has an account');
  assert.equal(mail.messages.length, before + 1);
  await ask('lee@outside.org');
  await ask('lee@outside.org');
  await ask('lee@outside.org');
  assert.equal(mail.messages.length, before + 3, 'three an hour');

  const sent = mail.messages.at(-1).text.replace(/=\r\n/g, '');
  const path = sent.match(/builds\.example\.com(\/password\/[\w.-]+)/)[1];
  assert.match(sent, /1 hour/);
  assert.equal((await lee('/admin/people')).status, 403);
  assert.match(await text(call(path)), />Reset Password</);
  const fresh = signedIn(await choose(path, 'a new password'));
  assert.match(await text(fresh('/admin')), /My builds/);
  assert.doesNotMatch(await text(lee('/admin')), /My builds/);
  assert.equal((await login('lee@outside.org', 'long enough')).status, 401);
});

test('people change their own name and password on their profile', async () => {
  const pat = signedIn(await choose(await invite('pat@example.com', 'tester'), 'pat password'));
  const elsewhere = signedIn(await login('pat@example.com', 'pat password'));
  assert.match(await text(pat('/admin')), /class="me role-tester" href="\/admin\/profile"[^>]*><span class="initials" aria-hidden="true">P<\/span><span><strong>pat<\/strong>Tester</);
  for (const send of [call, admin]) assert.notEqual((await send('/admin/profile')).status, 200, 'only for people with an account');
  assert.doesNotMatch(await text(admin('/admin')), /admin\/profile/);

  const refused = await pat('/admin/profile/name', post({ first_name: '  ', last_name: 'Lee' }));
  assert.equal(refused.status, 422);
  assert.match(await refused.text(), /name="last_name"[^>]* value="Lee"[\s\S]*Enter your first name/);
  await pat('/admin/profile/name', post({ first_name: ' Pat ', last_name: ' <b>  Van Lee ', email: 'lee@outside.org', role: 'admin' }));
  const page = await text(pat('/admin/profile?saved=name'));
  assert.match(page, /Name saved/);
  assert.match(page, /<strong>Pat &lt;b&gt; Van Lee<\/strong>Tester/, 'the role stays');
  assert.match(page, />PL<\/span>/);
  assert.match(page, /name="first_name"[^>]* value="Pat"[\s\S]*name="last_name"[^>]* value="&lt;b&gt; Van Lee"/);
  assert.match(page, /pat@example\.com/);

  const change = (current, password, again = password) => pat('/admin/profile/password', post({ current, password, again }));
  assert.match(await text(change('wrong', 'pat has a new one')), /current password isn’t right/);
  for (const [password, again] of [['short'], ['long enough', 'different'], ['PAT@example.com']]) assert.equal((await change('pat password', password, again)).status, 422);
  assert.equal((await login('pat@example.com', 'pat password')).status, 302, 'still the old one');
  const fresh = signedIn(await change('pat password', 'pat has a new one'));
  assert.match(await text(fresh('/admin/profile?saved=password')), /Password changed/);
  for (const old of [pat, elsewhere]) assert.equal((await old('/admin/profile')).headers.get('location'), '/login', 'signed out');
  assert.equal((await login('pat@example.com', 'pat password')).status, 401);
  signedIn(await login('pat@example.com', 'pat has a new one'));

  for (let i = 0; i < 10; i++) await fresh('/admin/profile/password', post({ current: `guess ${i}`, password: 'x', again: 'x' }));
  assert.equal((await fresh('/admin/profile/password', post({ current: 'pat has a new one', password: 'yet another one', again: 'yet another one' }))).status, 429);
});

test('managers look after people, but never admins, and can’t take over an account', async () => {
  const mia = signedIn(await choose(await invite('mia@example.com', 'manager'), 'mia password'));
  await choose(await invite('ada@example.com', 'admin'), 'ada password');
  const link = (email, how) => mia('/admin/people/link', post({ email, how }));
  assert.equal((await mia('/admin/people/add', post({ first_name: 'X', email: 'x@example.com', role: 'admin', how: 'copy' }))).status, 422);
  const path = await invite('dan@example.com', 'developer', mia);
  assert.equal((await link('dan@example.com', 'copy')).status, 200, 'not joined yet');
  const dan = signedIn(await choose(path, 'dan password'));
  assert.equal((await link('dan@example.com', 'copy')).status, 422, 'could be used to sign in as them');
  assert.equal((await link('dan@example.com', 'send')).status, 200);
  assert.equal((await admin('/admin/people/link', post({ email: 'dan@example.com', how: 'copy' }))).status, 200);
  for (const how of ['send', 'copy']) assert.equal((await link('ada@example.com', how)).status, 422);
  for (const email of ['ada@example.com', 'mia@example.com', 'nobody@example.com']) assert.equal((await mia('/admin/people/remove', post({ email }))).status, 422, email);

  const reset = new URL((await (await admin('/admin/people/link', post({ email: 'dan@example.com', how: 'copy' }))).json()).link).pathname;
  await admin('/admin/people', post({ email: 'dan@example.com', blocked: '1' }));
  assert.equal((await call(reset)).status, 404);
  assert.match(await text(login('dan@example.com', 'dan password')), /access has been turned off/);
  assert.match(await text(login('dan@example.com', 'wrong')), /isn’t right/);
  await admin('/admin/people', post({ email: 'dan@example.com', blocked: '0' }));
  assert.equal((await dan('/')).status, 302);

  assert.equal((await mia('/admin/people/remove', post({ email: 'dan@example.com' }))).status, 302);
  assert.equal((await login('dan@example.com', 'dan password')).status, 401);
  assert.doesNotMatch(await text(dan('/admin')), /class="sidebar"/);
  await choose(await invite('dan@example.com', 'tester'), 'dan is back');
  assert.doesNotMatch(await text(dan('/admin')), /class="sidebar"/, 'an old sign-in stays ended');
});

test('signing in as someone ends the admin sign-in in that browser', async () => {
  const path = await invite('eve@example.com', 'tester');
  assert.match(await text(admin(path)), /signed in as the admin/);
  const res = await choose(path, 'eve password', 'eve password', { cookie });
  assert.ok(res.headers.getSetCookie().some((each) => each.startsWith('session=;')));
});

test('admins manage people, and can preview the other roles', async () => {
  const bob = await signInAs('bob@example.com', { name: 'Bob <b>' });
  const people = await text(admin('/admin/people'));
  assert.match(people, /Bob &lt;b&gt;/);
  assert.deepEqual([...people.matchAll(/data-role-group="(\w+)"/g)].map((match) => match[1]), ['admin', 'manager', 'developer', 'tester', 'member']);
  assert.match(people.split('data-role-group="tester"')[1], /bob@example\.com/, 'under their own role');
  assert.doesNotMatch(people, /data-show-role/);
  assert.doesNotMatch(people, /class="number">0/, 'no number on an empty role');
  assert.equal((await admin('/admin/people', post({ email: 'bob@example.com', role: 'owner' }))).status, 422);
  assert.equal((await admin('/admin/people', post({ email: 'nobody@example.com', role: 'admin' }))).status, 422);
  assert.equal((await admin('/admin/permissions', post({ role: 'admin', permission: 'all', on: '' }))).status, 422);
  assert.equal((await admin('/admin/permissions', post({ role: 'tester', permission: '__proto__', on: '1' }))).status, 422);

  await makeRole('bob@example.com', 'admin');
  assert.equal((await bob('/admin/permissions')).status, 200);
  assert.equal((await bob('/admin/people', post({ email: 'bob@example.com', role: 'tester' }))).status, 422, 'not their own role');

  const preview = cookieOf(await admin('/admin/preview', post({ role: 'tester' })));
  const asTester = (url, options = {}) => call(url, { ...options, headers: { cookie: `${cookie}; ${preview}` } });
  assert.match(await text(asTester('/admin')), /seeing the site as a <strong>Tester/);
  assert.equal((await asTester('/admin/permissions')).status, 403);
  assert.match((await asTester('/admin/preview', post({ role: '' }))).headers.get('set-cookie'), /^preview=;/);
  assert.match(await text(call('/admin', { headers: { cookie: preview } })), /Admin sign in/, 'no way in by itself');
  assert.ok((await call('/admin/login', post({ password: 'test-only' }))).headers.getSetCookie().some((each) => each.startsWith('preview=;')), 'logging in ends a preview');

  await admin('/admin/people', post({ email: 'bob@example.com', blocked: '1' }));
  assert.match(await text(bob('/admin')), /Admin sign in/, 'signed out at once');
  const again = await comeBack({ email: 'bob@example.com', name: 'Bob', hd: 'example.com' });
  assert.equal(again.status, 403);
  assert.match(await again.text(), /access has been turned off/);
  await admin('/admin/people', post({ email: 'bob@example.com', blocked: '0' }));
  assert.equal((await bob('/admin')).status, 200);
});

test('downloads show who was signed in, also when iOS installs without cookies', async () => {
  const ann = await signInAs('ann@example.com');
  const { id } = await (await upload('app.ipa')).json();
  await ann(`/b/${id}/download`);
  await call(`/b/${id}/download`);
  const page = await text(ann(`/b/${id}`));
  const manifestUrl = new URL(new URL(page.match(/href="(itms-services:[^"]+)"/)[1].replaceAll('&amp;', '&')).searchParams.get('url'));
  const manifest = plist.parse(await text(call(manifestUrl.pathname + manifestUrl.search)));
  const file = new URL(manifest.items[0].assets[0].url);
  await call(file.pathname + file.search);
  const forged = `${Buffer.from('boss@example.com').toString('base64url')}.99999999999999.forged`;
  await call(`/b/${id}/download?by=${forged}`);
  const devices = await text(admin(`/admin/${id}`));
  assert.equal(devices.match(/class="by">ann@example\.com/g).length, 2);
  assert.equal(devices.match(/class="by"/g).length, 2);
  await admin(`/admin/${id}/delete`, post({}));
});

test('guessing someone’s password is stopped after 10 tries', async () => {
  for (let i = 0; i < 10; i++) await login('gus@example.com', `guess ${i}`);
  assert.equal((await login('gus@example.com', 'guess')).status, 429);
});

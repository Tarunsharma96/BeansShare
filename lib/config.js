import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const env = process.env;

const hosted = Boolean(env.VERCEL);
const R2_SETTINGS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'];
// Vercel has no permanent disk, so there builds always live in R2.
const useR2 = hosted || R2_SETTINGS.some((name) => name !== 'R2_BUCKET' && env[name]);

/** Settings that still have to be filled in before the site can run. */
const missing = [];
if (useR2) missing.push(...R2_SETTINGS.filter((name) => !env[name]));
if (hosted) {
  if (!env.CRON_SECRET) missing.push('CRON_SECRET');
  if ((env.ADMIN_PASSWORD ?? '').length < 16) missing.push('ADMIN_PASSWORD (at least 16 characters)');
}

// First run on your own computer without a password: make one instead of starting unprotected.
if (!hosted && !env.ADMIN_PASSWORD) {
  env.ADMIN_PASSWORD = crypto.randomBytes(12).toString('base64url');
  fs.appendFileSync(envFile, `\nADMIN_PASSWORD=${env.ADMIN_PASSWORD}\n`, { mode: 0o600 });
  console.log(`Created an admin password. Find it in ${envFile}`);
}

const dataDir = path.resolve(root, env.DATA_DIR || 'data');

/** The key that signs sessions and install links. */
function signingSecret() {
  // Derived from the R2 key because serverless instances share no disk. It must not come
  // from the admin password: visitors see signed links and could test guesses against them.
  if (useR2) return crypto.createHmac('sha256', env.R2_SECRET_ACCESS_KEY || crypto.randomBytes(32)).update('beansshare-signing').digest('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'secret');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(file, 'utf8').trim();
}

function trustProxy(value) {
  if (!value) return hosted ? 1 : 'loopback';
  return /^\d+$/.test(value) ? Number(value) : value;
}

/** Accepts the bare account ID or the full endpoint address that Cloudflare shows. */
function r2Endpoint(value = '') {
  const url = /^https?:\/\//.test(value) ? value : `https://${value}.r2.cloudflarestorage.com`;
  return URL.canParse(url) ? new URL(url).origin : '';
}

/** The account emails are sent from, or null. Gmail needs only the user name and an app password. */
function mailAccount() {
  if (!env.SMTP_USER || !env.SMTP_PASSWORD) return null;
  const host = env.SMTP_HOST || 'smtp.gmail.com';
  return {
    host,
    port: Number(env.SMTP_PORT || 465),
    user: env.SMTP_USER,
    password: host === 'smtp.gmail.com' ? env.SMTP_PASSWORD.replace(/\s/g, '') : env.SMTP_PASSWORD, // Google shows it with spaces
    from: env.MAIL_FROM || env.SMTP_USER,
  };
}

/** Signing in with Google, or null until both values are set. */
function googleClient() {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  // The tests use a pretend Google on this computer. It can never be used online.
  const pretend = !hosted && /^http:\/\/127\.0\.0\.1:\d+$/.test(env.GOOGLE_TEST_SERVER ?? '') && env.GOOGLE_TEST_SERVER;
  return {
    id: env.GOOGLE_CLIENT_ID.trim(),
    secret: env.GOOGLE_CLIENT_SECRET.trim(),
    domain: companyDomain,
    authUrl: pretend ? `${pretend}/auth` : 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: pretend ? `${pretend}/token` : 'https://oauth2.googleapis.com/token',
  };
}

const companyDomain = (env.COMPANY_DOMAIN || 'beans.ai').trim().toLowerCase();
const vercelUrl = env.VERCEL_PROJECT_PRODUCTION_URL && `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;

const maxUploadMb = Number(env.MAX_UPLOAD_MB || 500);
const keepDays = Number(env.KEEP_DAYS || 14);

export const config = {
  hosted,
  missing,
  port: Number(env.PORT || 3000),
  publicUrl: (env.PUBLIC_URL || vercelUrl || '').replace(/\/+$/, ''),
  adminPassword: env.ADMIN_PASSWORD,
  cronSecret: env.CRON_SECRET,
  contactEmail: env.CONTACT_EMAIL,
  mail: mailAccount(),
  companyDomain,
  google: googleClient(),
  maxUploadBytes: maxUploadMb * 1024 * 1024,
  // For people who upload without logging in. Never more than the admin gets.
  visitorUploadBytes: Math.min(Number(env.VISITOR_MAX_UPLOAD_MB || 200), maxUploadMb) * 1024 * 1024,
  visitorLinkDays: Math.min(Number(env.VISITOR_LINK_DAYS || 5), keepDays),
  maxStorageBytes: Number(env.MAX_STORAGE_GB || (useR2 ? 9 : Infinity)) * 1024 ** 3,
  keepDays,
  trustProxy: trustProxy(env.TRUST_PROXY),
  dataDir,
  secret: signingSecret(),
  r2: useR2 && {
    endpoint: r2Endpoint(env.R2_ACCOUNT_ID),
    bucket: env.R2_BUCKET,
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  },
};

/** This computer's address on the local network, so phones can open links made on localhost. */
export function lanAddress() {
  return Object.values(os.networkInterfaces())
    .flat()
    .find((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))?.address;
}

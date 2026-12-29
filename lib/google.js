import crypto from 'node:crypto';
import { config } from './config.js';

// Signing in with a company Google account. Google sends people back with a code, which this server
// exchanges for their details directly, so nothing the browser says about who it is gets trusted.

export class SignInError extends Error {}

const random = () => crypto.randomBytes(24).toString('base64url');

/** Where to send someone to sign in, and what to remember in their browser until they're back. */
export function startSignIn(callback) {
  const [state, nonce, verifier] = [random(), random(), random() + random()];
  const url = new URL(config.google.authUrl);
  url.search = new URLSearchParams({
    client_id: config.google.id,
    redirect_uri: callback,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    hd: config.google.domain, // only what Google suggests; finishSignIn checks it
    prompt: 'select_account',
  });
  return { url: url.href, memory: [state, nonce, verifier].join('.') };
}

/** Returns the { email, name } Google vouches for. Throws a SignInError with words for the person signing in. */
export async function finishSignIn({ code, state, error }, memory, callback) {
  if (error === 'access_denied') throw new SignInError('Sign-in was cancelled.');
  const [expected, nonce, verifier] = String(memory ?? '').split('.');
  if (!verifier || typeof code !== 'string' || state !== expected) throw new SignInError('That sign-in took too long or was started in another browser. Try again.');

  const { id, secret, domain, tokenUrl } = config.google;
  let claims;
  try {
    const res = await fetch(tokenUrl, {
      method: 'POST',
      body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: callback, grant_type: 'authorization_code', code_verifier: verifier }),
      signal: AbortSignal.timeout(8000),
    });
    const answer = await res.json();
    if (!res.ok) throw new Error(`${res.status} ${answer.error}`);
    // It came straight from Google over HTTPS, so its signature doesn't need checking as well.
    claims = JSON.parse(Buffer.from(answer.id_token.split('.')[1], 'base64url').toString());
  } catch (err) {
    console.error('Google sign-in failed:', err.message);
    throw new SignInError('Google couldn’t confirm who you are. Try again in a moment.');
  }
  const genuine = ['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) && claims.aud === id && claims.nonce === nonce && claims.exp * 1000 > Date.now();
  if (!genuine) throw new SignInError('Google couldn’t confirm who you are. Try again in a moment.');
  const email = String(claims.email ?? '').toLowerCase();
  // `hd` is set only for accounts the company manages. A personal account can also be registered to a company address.
  if (claims.email_verified !== true || claims.hd !== domain || !email.endsWith(`@${domain}`)) {
    throw new SignInError(`Use your @${domain} Google account. Other accounts can’t sign in here.`);
  }
  return { email, name: String(claims.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) };
}

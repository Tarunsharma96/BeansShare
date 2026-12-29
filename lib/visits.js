// Works out which device a download came from, and roughly where, from what the request already says.

// iOS names a device by its model code.
const APPLE = {
  'iPhone10,1': 'iPhone 8', 'iPhone10,4': 'iPhone 8', 'iPhone10,2': 'iPhone 8 Plus', 'iPhone10,5': 'iPhone 8 Plus', 'iPhone10,3': 'iPhone X', 'iPhone10,6': 'iPhone X',
  'iPhone11,2': 'iPhone XS', 'iPhone11,4': 'iPhone XS Max', 'iPhone11,6': 'iPhone XS Max', 'iPhone11,8': 'iPhone XR',
  'iPhone12,1': 'iPhone 11', 'iPhone12,3': 'iPhone 11 Pro', 'iPhone12,5': 'iPhone 11 Pro Max', 'iPhone12,8': 'iPhone SE (2nd generation)',
  'iPhone13,1': 'iPhone 12 mini', 'iPhone13,2': 'iPhone 12', 'iPhone13,3': 'iPhone 12 Pro', 'iPhone13,4': 'iPhone 12 Pro Max',
  'iPhone14,4': 'iPhone 13 mini', 'iPhone14,5': 'iPhone 13', 'iPhone14,2': 'iPhone 13 Pro', 'iPhone14,3': 'iPhone 13 Pro Max', 'iPhone14,6': 'iPhone SE (3rd generation)',
  'iPhone14,7': 'iPhone 14', 'iPhone14,8': 'iPhone 14 Plus', 'iPhone15,2': 'iPhone 14 Pro', 'iPhone15,3': 'iPhone 14 Pro Max',
  'iPhone15,4': 'iPhone 15', 'iPhone15,5': 'iPhone 15 Plus', 'iPhone16,1': 'iPhone 15 Pro', 'iPhone16,2': 'iPhone 15 Pro Max',
  'iPhone17,3': 'iPhone 16', 'iPhone17,4': 'iPhone 16 Plus', 'iPhone17,1': 'iPhone 16 Pro', 'iPhone17,2': 'iPhone 16 Pro Max', 'iPhone17,5': 'iPhone 16e',
  'iPhone18,3': 'iPhone 17', 'iPhone18,1': 'iPhone 17 Pro', 'iPhone18,2': 'iPhone 17 Pro Max', 'iPhone18,4': 'iPhone Air',
};
const isAppleCode = (code) => typeof code === 'string' && /^(iPhone|iPad|iPod)\d{1,2},\d{1,2}$/.test(code);
// A model newer than this list keeps its code, such as "iPhone (iPhone19,1)".
const appleName = (code) => APPLE[code] ?? `${code.match(/^\D+/)[0]} (${code})`;

const isVersion = (text) => typeof text === 'string' && /^\d{1,3}(\.\d{1,3}){0,3}$/.test(text);
const tidy = (version) => version.replace(/(\.0)+$/, '');
const unquote = (text) => String(text ?? '').replace(/^"|"$/g, '').trim();

/** What iOS itself says while installing. Browsers never give the model, and newer ones give an old version. */
export function installer(userAgent) {
  const [, os, code] = String(userAgent ?? '').match(/\biOS\/([\d.]+) model\/([\w,]+)/) ?? [];
  return isAppleCode(code) && isVersion(os) ? { code, os } : null;
}

/** Returns { platform, model, os }. `known` is what the iOS installer said when it asked for the build. */
export function deviceOf(headers, known = {}) {
  const ua = String(headers['user-agent'] ?? '');
  const apple = installer(ua) ?? (isAppleCode(known.code) && isVersion(known.os) ? known : null);
  if (apple) return { platform: 'ios', model: appleName(apple.code), os: `iOS ${tidy(apple.os)}` };

  const [, kind, major, minor] = ua.match(/\b(iPhone|iPad|iPod)\b.*? OS (\d+)_(\d+)/) ?? [];
  if (kind) {
    const [, safari] = ua.match(/ Version\/([\d.]+)/) ?? [];
    const os = parseInt(safari, 10) > Number(major) && isVersion(safari) ? safari : `${major}.${minor}`; // Safari 26 and later still say iOS 18 here
    return { platform: 'ios', model: kind, os: `iOS ${tidy(os)}` };
  }

  const [, android, rest = ''] = ua.match(/\bAndroid ([\d.]+)(?:; ([^;)]+))?/) ?? [];
  if (android) {
    // Chrome hides both behind "Android 10; K" and sends them separately when asked.
    const hinted = unquote(headers['sec-ch-ua-platform-version']);
    const model = unquote(headers['sec-ch-ua-model']) || rest.replace(/ Build\/.*$/, '').trim();
    const os = isVersion(hinted) ? hinted : /^K$/.test(rest) || !isVersion(android) ? null : android;
    return {
      platform: 'android',
      model: !model || model === 'K' ? 'Android device' : (/^SM-/.test(model) ? `Samsung ${model}` : model).slice(0, 40),
      os: os ? `Android ${tidy(os)}` : 'Android',
    };
  }
  const computer = [[/Windows/, 'Windows'], [/Macintosh/, 'Mac'], [/CrOS/, 'Chromebook'], [/Linux/, 'Linux']].find(([pattern]) => pattern.test(ua));
  return { platform: 'other', model: computer ? `${computer[1]} computer` : 'Unknown device', os: null };
}

/** The headers to ask Chrome for, so an Android phone's model and version arrive with the download. */
export const DEVICE_HINTS = 'Sec-CH-UA-Model, Sec-CH-UA-Platform-Version';

/**
 * Where the request came from, to the nearest city, or null. Vercel works it out from the IP address and
 * replaces any such headers a visitor sends, so use this only there.
 */
export function placeOf(headers) {
  const country = headers['x-vercel-ip-country'];
  if (!/^[A-Z]{2}$/.test(country ?? '')) return null;
  let city = '';
  try {
    city = decodeURIComponent(headers['x-vercel-ip-city'] ?? '');
  } catch {} // not encoded as expected: the country is enough
  const degrees = (name, max) => {
    const value = Number.parseFloat(headers[name]);
    return Math.abs(value) <= max ? Math.round(value * 10) / 10 : null; // about 10 km, no closer than the city
  };
  const code = headers['x-vercel-ip-country-region'] ?? '';
  const region = /^[A-Z\d]{1,3}$/.test(code) ? code : ''; // the state
  return { country, region, city, lat: degrees('x-vercel-ip-latitude', 90), lon: degrees('x-vercel-ip-longitude', 180) };
}

const cut = (text, bytes) => Buffer.from(text ?? '').subarray(0, bytes).toString().replace(/\uFFFD+$/, '');

// A download is kept as the name of a tiny file: many can be added at once and read back with one request.
// `email` is whoever downloaded it, if they were signed in. One too long for a file name is left out.
export const encodeVisit = ({ at, platform, model, os, country, region, city, lat, lon, email }) =>
  Buffer.from(JSON.stringify([at, platform[0], cut(model, 40), cut(os, 16), country ?? '', cut(city, 48), lat ?? '', lon ?? '', region ?? '', ...(email && email.length <= 80 ? [email] : [])])).toString('base64url');

export function decodeVisit(name) {
  try {
    const [at, platform, model, os, country, city, lat, lon, region = '', email = null] = JSON.parse(Buffer.from(name, 'base64url').toString());
    return { at, platform: { a: 'android', i: 'ios' }[platform] ?? 'other', model, os, country, region, city, lat: lat === '' ? null : lat, lon: lon === '' ? null : lon, ...(email && { email }) };
  } catch {
    return null; // not one of ours
  }
}

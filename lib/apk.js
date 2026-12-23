// Minimal readers for Android's binary XML (AndroidManifest.xml) and resource
// table (resources.arsc): just enough for the name, version and icon.
import { drawIcon } from './drawable.js';

const CHUNK = { STRINGS: 0x0001, TABLE: 0x0002, XML: 0x0003, XML_START: 0x0102, XML_END: 0x0103, XML_IDS: 0x0180, PACKAGE: 0x0200, TYPE: 0x0201 };
const VALUE = { REFERENCE: 0x01, STRING: 0x03, DYNAMIC_REFERENCE: 0x07, INT_DEC: 0x10, INT_HEX: 0x11, BOOLEAN: 0x12 };
const NONE = 0xffffffff;
const ANY_DENSITY = 0xfffe;
const NO_DENSITY = 0xffff;

// Release builds may strip attribute names, so attributes are matched by id.
export const ATTR = {
  label: 0x01010001,
  icon: 0x01010002,
  debuggable: 0x0101000f,
  drawable: 0x01010199,
  minSdkVersion: 0x0101020c,
  versionCode: 0x0101021b,
  versionName: 0x0101021c,
  targetSdkVersion: 0x01010270,
};

const SCREENS = [['Small', 0x01010284], ['Normal', 0x01010285], ['Large', 0x01010286], ['Extra large', 0x010102bf]];
const DENSITIES = { 120: 'ldpi', 160: 'mdpi', 213: 'tvdpi', 240: 'hdpi', 320: 'xhdpi', 480: 'xxhdpi', 640: 'xxxhdpi' };

function* chunks(buf, start, end) {
  let at = start;
  while (at + 8 <= end) {
    const chunk = { type: buf.readUInt16LE(at), headerSize: buf.readUInt16LE(at + 2), size: buf.readUInt32LE(at + 4), at };
    if (chunk.size < 8 || at + chunk.size > end) return;
    yield chunk;
    at += chunk.size;
  }
}

function stringPool(buf, { at }) {
  const count = buf.readUInt32LE(at + 8);
  const utf8 = (buf.readUInt32LE(at + 16) & 0x100) !== 0;
  const base = at + buf.readUInt32LE(at + 20);
  const offsets = at + buf.readUInt16LE(at + 2);
  return (index) => {
    if (index >= count) return null;
    let p = base + buf.readUInt32LE(offsets + index * 4);
    if (utf8) {
      p += buf[p] & 0x80 ? 2 : 1; // length in UTF-16 units, not needed
      let length = buf[p++];
      if (length & 0x80) length = ((length & 0x7f) << 8) | buf[p++];
      return buf.toString('utf8', p, p + length);
    }
    let length = buf.readUInt16LE(p);
    p += 2;
    if (length & 0x8000) {
      length = ((length & 0x7fff) << 16) | buf.readUInt16LE(p);
      p += 2;
    }
    return buf.toString('utf16le', p, p + length * 2);
  };
}

/** Returns the elements of a binary XML file: [{ name, attrs: Map<id|name, value>, children }]. */
export function readXml(buf) {
  if (buf.length < 8 || buf.readUInt16LE(0) !== CHUNK.XML) throw new Error('Not a binary XML file');
  const elements = [];
  const open = [];
  let strings = () => null;
  let ids = [];
  for (const chunk of chunks(buf, buf.readUInt16LE(2), buf.length)) {
    if (chunk.type === CHUNK.STRINGS) strings = stringPool(buf, chunk);
    if (chunk.type === CHUNK.XML_IDS) {
      ids = [];
      for (let p = chunk.at + chunk.headerSize; p < chunk.at + chunk.size; p += 4) ids.push(buf.readUInt32LE(p));
    }
    if (chunk.type === CHUNK.XML_END) open.pop();
    if (chunk.type !== CHUNK.XML_START) continue;
    const ext = chunk.at + chunk.headerSize;
    const attrs = new Map();
    const first = ext + buf.readUInt16LE(ext + 8);
    const attrSize = buf.readUInt16LE(ext + 10);
    const attrCount = buf.readUInt16LE(ext + 12);
    for (let i = 0; i < attrCount; i++) {
      const p = first + i * attrSize;
      const nameIndex = buf.readUInt32LE(p + 4);
      const raw = buf.readUInt32LE(p + 8);
      const type = buf[p + 15];
      const data = buf.readUInt32LE(p + 16);
      const string = type === VALUE.STRING ? strings(data) : raw !== NONE ? strings(raw) : null;
      attrs.set(ids[nameIndex] || strings(nameIndex), { type, data, string });
    }
    const element = { name: strings(buf.readUInt32LE(ext + 4)), attrs, children: [] };
    open.at(-1)?.children.push(element);
    open.push(element);
    elements.push(element);
  }
  return elements;
}

/** Returns lookup(resourceId) => [{ type, data, string, density, defaultLocale }], and lookup.densities. */
export function readTable(buf) {
  if (buf.length < 12 || buf.readUInt16LE(0) !== CHUNK.TABLE) throw new Error('Not a resource table');
  let strings = () => null;
  const types = new Map(); // (package << 8 | type) => type chunks, one per configuration
  for (const chunk of chunks(buf, buf.readUInt16LE(2), buf.length)) {
    if (chunk.type === CHUNK.STRINGS) strings = stringPool(buf, chunk);
    if (chunk.type !== CHUNK.PACKAGE) continue;
    const packageId = buf.readUInt32LE(chunk.at + 8);
    for (const inner of chunks(buf, chunk.at + chunk.headerSize, chunk.at + chunk.size)) {
      if (inner.type !== CHUNK.TYPE) continue;
      const key = (packageId << 8) | buf[inner.at + 8];
      if (!types.has(key)) types.set(key, []);
      types.get(key).push(inner);
    }
  }

  function entryOffset({ at, headerSize }, index) {
    const flags = buf[at + 9];
    const count = buf.readUInt32LE(at + 12);
    const table = at + headerSize;
    if (flags & 0x01) { // sparse
      for (let i = 0; i < count; i++) {
        if (buf.readUInt16LE(table + i * 4) === index) return buf.readUInt16LE(table + i * 4 + 2) * 4;
      }
      return null;
    }
    if (index >= count) return null;
    if (flags & 0x02) { // 16-bit offsets
      const offset = buf.readUInt16LE(table + index * 2);
      return offset === 0xffff ? null : offset * 4;
    }
    const offset = buf.readUInt32LE(table + index * 4);
    return offset === NONE ? null : offset;
  }

  let left = 20_000; // resources can refer to each other in circles
  const lookup = (id) => {
    if (!left--) throw new Error('Too many references');
    const values = [];
    for (const chunk of types.get(id >>> 16) ?? []) {
      const offset = entryOffset(chunk, id & 0xffff);
      if (offset === null) continue;
      const entry = chunk.at + buf.readUInt32LE(chunk.at + 16) + offset;
      const flags = buf.readUInt16LE(entry + 2);
      let type, data;
      if (flags & 0x08) { // compact entry
        type = flags >> 8;
        data = buf.readUInt32LE(entry + 4);
      } else {
        if (flags & 0x01) continue; // styles, arrays and other bags
        const value = entry + buf.readUInt16LE(entry);
        type = buf[value + 3];
        data = buf.readUInt32LE(value + 4);
      }
      const config = chunk.at + 20;
      values.push({
        type,
        data,
        string: type === VALUE.STRING ? strings(data) : null,
        density: buf.readUInt16LE(config + 14),
        defaultLocale: buf.readUInt32LE(config + 8) === 0,
      });
    }
    return values;
  };
  lookup.densities = new Set([...types.values()].flat().map(({ at }) => buf.readUInt16LE(at + 20 + 14)));
  return lookup;
}

/** Follows references until it reaches concrete values. */
export function resolve(value, lookup, depth = 0) {
  if (!value) return [];
  if (value.type !== VALUE.REFERENCE && value.type !== VALUE.DYNAMIC_REFERENCE) return [value];
  if (!lookup || depth > 8) return [];
  return lookup(value.data).flatMap((next) => resolve(next, lookup, depth + 1));
}

export function asText(value, lookup) {
  const values = resolve(value, lookup);
  const best = values.find((v) => v.defaultLocale) ?? values[0];
  if (!best) return null;
  if (best.string !== null) return best.string;
  return best.type === VALUE.INT_DEC || best.type === VALUE.INT_HEX ? String(best.data) : null;
}

/** Icon file paths, sharpest bitmap first, then XML drawables. */
function iconPaths(value, lookup) {
  const rank = (v) => (v.density === ANY_DENSITY || v.density === NO_DENSITY ? 0 : v.density);
  const files = resolve(value, lookup).filter((v) => v.string).sort((a, b) => rank(b) - rank(a));
  return [...new Set(files.map((v) => v.string))];
}

const isBitmap = (buf) =>
  buf.subarray(1, 4).toString('latin1') === 'PNG' ||
  buf.subarray(8, 12).toString('latin1') === 'WEBP' ||
  (buf[0] === 0xff && buf[1] === 0xd8);

/** The icon Android 8 and later show. Many apps never update their older image icons. */
async function findAdaptiveIcon(zip, value, lookup) {
  for (const path of iconPaths(value, lookup).reverse()) {
    const file = await zip.read(path);
    if (!file || isBitmap(file)) continue;
    try {
      return await drawIcon(zip, readXml(file), lookup, { readXml, resolve, isBitmap });
    } catch {
      // Uses something we can't draw. The image icon will do.
    }
  }
  return null;
}

async function findIcon(zip, value, lookup, depth = 0) {
  const drawables = [];
  for (const path of iconPaths(value, lookup)) {
    const file = await zip.read(path);
    if (!file) continue;
    if (isBitmap(file)) return file;
    drawables.push(file);
  }
  if (depth > 3) return null;
  // Adaptive icon: use the foreground layer when it is a bitmap.
  for (const file of drawables) {
    let layers;
    try {
      layers = readXml(file);
    } catch {
      continue;
    }
    const layer = layers.find((e) => e.name === 'foreground') ?? layers.find((e) => e.attrs.has(ATTR.drawable));
    const icon = layer && (await findIcon(zip, layer.attrs.get(ATTR.drawable), lookup, depth + 1));
    if (icon) return icon;
  }
  return null;
}

function readDetails(zip, elements, lookup) {
  const find = (name, id) => resolve(elements.find((e) => e.name === name)?.attrs.get(id), lookup)[0];
  const abis = zip.entries.map((e) => /^lib\/([^/]+)\/[^/]+\.so$/.exec(e.fileName)?.[1]).filter(Boolean);
  return {
    target_os: asText(find('uses-sdk', ATTR.targetSdkVersion), lookup),
    // Android treats every size as supported unless the manifest says otherwise.
    screens: SCREENS.filter(([, id]) => find('supports-screens', id)?.data !== 0).map(([name]) => name),
    densities: Object.keys(DENSITIES).filter((dpi) => lookup?.densities.has(Number(dpi))).map((dpi) => DENSITIES[dpi]),
    architectures: [...new Set(abis)].sort().slice(0, 10),
    debuggable: Boolean(find('application', ATTR.debuggable)?.data),
  };
}

export async function parseApk(zip) {
  const elements = readXml(await zip.read('AndroidManifest.xml'));
  const table = await zip.read('resources.arsc');
  const lookup = table ? readTable(table) : null;
  const manifest = elements.find((e) => e.name === 'manifest');
  const app = elements.find((e) => e.name === 'application');
  const sdk = elements.find((e) => e.name === 'uses-sdk');
  if (!manifest) throw new Error('The manifest has no <manifest> element');
  const attr = (element, id) => asText(element?.attrs.get(id), lookup);
  const bundleId = manifest.attrs.get('package')?.string ?? null;

  let icon = null;
  try {
    const value = app?.attrs.get(ATTR.icon);
    icon = (await findAdaptiveIcon(zip, value, lookup)) ?? (await findIcon(zip, value, lookup));
  } catch {
    // A build without a readable icon is still worth sharing.
  }
  return {
    platform: 'android',
    name: attr(app, ATTR.label) || bundleId,
    bundleId,
    version: attr(manifest, ATTR.versionName),
    buildNumber: attr(manifest, ATTR.versionCode),
    minOs: attr(sdk, ATTR.minSdkVersion),
    signing: null,
    details: readDetails(zip, elements, lookup),
    icon,
  };
}

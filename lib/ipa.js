import zlib from 'node:zlib';
import * as plist from 'plist';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const DEVICES = { 1: 'iPhone', 2: 'iPad' };

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
}

/** Xcode ships icons as "CgBI" PNGs that only Apple software can open. Convert them back. */
export function normalizePng(png) {
  if (!png.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  const parts = [];
  for (let at = 8; at + 12 <= png.length; ) {
    const length = png.readUInt32BE(at);
    parts.push({ type: png.toString('latin1', at + 4, at + 8), data: png.subarray(at + 8, at + 8 + length) });
    at += length + 12;
  }
  if (parts[0]?.type !== 'CgBI') return png;

  const header = parts.find((p) => p.type === 'IHDR').data;
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)];
  const [bitDepth, colorType, interlace] = [header[8], header[9], header[12]];
  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) return null;
  const rowSize = width * 4 + 1;
  if (rowSize * height > 64 * 1024 * 1024) return null;
  const pixels = zlib.inflateRawSync(Buffer.concat(parts.filter((p) => p.type === 'IDAT').map((p) => p.data)), {
    maxOutputLength: rowSize * height,
  });
  // Channels are stored BGRA. PNG filters work per channel, so swapping the
  // filtered bytes is equivalent to swapping the pixels.
  for (let row = 0; row < height; row++) {
    for (let p = row * rowSize + 1; p < (row + 1) * rowSize; p += 4) {
      const blue = pixels[p];
      pixels[p] = pixels[p + 2];
      pixels[p + 2] = blue;
    }
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Works out who can install the build from its provisioning profile. */
function readSigning(file) {
  if (!file) return { type: 'none' };
  // The profile is a signed envelope around a plain XML property list.
  const text = file.toString('utf8');
  const start = text.indexOf('<?xml');
  const end = text.indexOf('</plist>');
  if (start < 0 || end < 0) return { type: 'unknown' };
  const profile = plist.parse(text.slice(start, end + 8));
  const devices = profile.ProvisionedDevices?.length ?? 0;
  let type = 'app-store';
  if (profile.ProvisionsAllDevices) type = 'enterprise';
  else if (devices) type = profile.Entitlements?.['get-task-allow'] ? 'development' : 'ad-hoc';
  const expires = profile.ExpirationDate ? new Date(profile.ExpirationDate).getTime() : null;
  return { type, devices, expires };
}

async function findIcon(zip, root, info) {
  const names = [info.CFBundleIcons, info['CFBundleIcons~ipad']]
    .flatMap((icons) => icons?.CFBundlePrimaryIcon?.CFBundleIconFiles ?? [])
    .concat(info.CFBundleIconFiles ?? [], info.CFBundleIconFile ?? [])
    .map((name) => root + String(name).replace(/\.png$/i, ''));
  const files = zip.entries
    .filter((e) => /\.png$/i.test(e.fileName) && names.some((name) => e.fileName.startsWith(name)))
    .sort((a, b) => b.uncompressedSize - a.uncompressedSize);
  return files.length ? normalizePng(await zip.read(files[0].fileName)) : null;
}

export async function parseIpa(zip, root) {
  const info = plist.parse(await zip.read(`${root}Info.plist`));
  let signing = { type: 'unknown' };
  let icon = null;
  try {
    signing = readSigning(await zip.read(`${root}embedded.mobileprovision`));
  } catch {
    // Keep the build; only the signing hint is lost.
  }
  try {
    icon = await findIcon(zip, root, info);
  } catch {
    // Same for the icon.
  }
  const text = (value) => (value === undefined || value === null ? null : String(value));
  return {
    platform: 'ios',
    name: text(info.CFBundleDisplayName) || text(info.CFBundleName) || text(info.CFBundleIdentifier),
    bundleId: text(info.CFBundleIdentifier),
    version: text(info.CFBundleShortVersionString),
    buildNumber: text(info.CFBundleVersion),
    minOs: text(info.MinimumOSVersion),
    signing,
    details: {
      devices: [info.UIDeviceFamily ?? []].flat().map((family) => DEVICES[family]).filter(Boolean),
      sdk: text(info.DTPlatformVersion),
    },
    icon,
  };
}

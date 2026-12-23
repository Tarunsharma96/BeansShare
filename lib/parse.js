import { Readable } from 'node:stream';
import yauzl from 'yauzl';
import { parseApk } from './apk.js';
import { parseIpa } from './ipa.js';

const MAX_ENTRY = 64 * 1024 * 1024;
const MAX_READ = 256 * 1024 * 1024; // in total, so a crafted file can't keep the server busy
const MAX_ENTRIES = 200_000;
const BLOCK = 1024 * 1024;

/** A problem with the uploaded file that the person uploading can act on. */
export class BuildError extends Error {}

/**
 * Lets the zip reader work on a file that may be in remote storage. It asks for many tiny
 * pieces, so whole blocks are fetched and the recent ones kept.
 */
class BlockReader extends yauzl.RandomAccessReader {
  constructor(readRange, size) {
    super();
    this.readRange = readRange;
    this.size = size;
    this.blocks = new Map();
  }

  block(index) {
    let block = this.blocks.get(index);
    if (!block) {
      block = this.readRange(index * BLOCK, Math.min((index + 1) * BLOCK, this.size));
      this.blocks.set(index, block);
      if (this.blocks.size > 16) this.blocks.delete(this.blocks.keys().next().value);
    }
    return block;
  }

  async *pieces(start, end) {
    for (let at = start; at < end; ) {
      const index = Math.floor(at / BLOCK);
      const block = await this.block(index);
      const piece = block.subarray(at - index * BLOCK, end - index * BLOCK);
      if (!piece.length) throw new Error('Unexpected end of file');
      yield piece;
      at += piece.length;
    }
  }

  _readStreamForRange(start, end) {
    return Readable.from(this.pieces(start, end), { objectMode: false });
  }
}

function openZip(readRange, size) {
  return new Promise((resolve, reject) => {
    yauzl.fromRandomAccessReader(new BlockReader(readRange, size), size, { lazyEntries: true, autoClose: false }, (err, file) => {
      if (err) return reject(err);
      if (file.entryCount > MAX_ENTRIES) return reject(new Error('Too many files in the zip'));
      const entries = [];
      let total = 0;
      file.on('error', reject);
      file.on('entry', (entry) => {
        entries.push(entry);
        file.readEntry();
      });
      file.on('end', () => {
        const byName = new Map(entries.map((e) => [e.fileName, e]));
        const read = (name) =>
          new Promise((done, fail) => {
            const entry = byName.get(name);
            if (!entry) return done(null);
            if (entry.uncompressedSize > MAX_ENTRY) return fail(new Error(`${name} is too large to read`));
            total += entry.uncompressedSize;
            if (total > MAX_READ) return fail(new Error('Too much to read'));
            file.openReadStream(entry, (error, stream) => {
              if (error) return fail(error);
              const parts = [];
              stream.on('data', (part) => parts.push(part));
              stream.on('error', fail);
              stream.on('end', () => done(Buffer.concat(parts)));
            });
          });
        resolve({ entries, has: (name) => byName.has(name), read, close: () => file.close() });
      });
      file.readEntry();
    });
  });
}

/** Reads name, version, icon and signing details from an APK or IPA of `size` bytes. */
export async function parseBuild(readRange, size) {
  let zip;
  try {
    zip = await openZip(readRange, size);
  } catch (err) {
    if (/^R2 /.test(err.message)) throw err; // storage trouble, not a bad file
    throw new BuildError('This file isn’t a valid APK or IPA. It may be incomplete, so try exporting it again.');
  }
  try {
    if (zip.has('AndroidManifest.xml')) return await parseApk(zip);
    const plistEntry = zip.entries.find((e) => /^Payload\/[^/]+\.app\/Info\.plist$/.test(e.fileName));
    if (plistEntry) return await parseIpa(zip, plistEntry.fileName.slice(0, -'Info.plist'.length));
    if (zip.has('BundleConfig.pb')) {
      throw new BuildError('This is an Android App Bundle (.aab), which phones can’t install. Build an APK instead.');
    }
    throw new BuildError('This file isn’t an APK or IPA.');
  } catch (err) {
    if (err instanceof BuildError) throw err;
    console.error('Could not read build:', err);
    throw new BuildError('The app details in this file couldn’t be read. It may be damaged, so try exporting it again.');
  } finally {
    zip.close();
  }
}

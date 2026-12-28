import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Keeps files in a folder, for running on one computer. Same interface as the R2 store. */
export function createDiskStore(root) {
  const file = (key) => path.join(root, 'files', key);
  const uploadDir = (uploadId) => path.join(root, 'tmp', uploadId);
  const etagOf = (body) => crypto.createHash('sha1').update(body).digest('hex');
  fs.rmSync(path.join(root, 'tmp'), { recursive: true, force: true }); // left by uploads cut off by a restart

  const store = {
    root: path.join(root, 'files'),

    async get(key) {
      if (!fs.existsSync(file(key))) return null;
      const body = fs.readFileSync(file(key));
      return { body, etag: etagOf(body) };
    },

    // Synchronous, so nothing can change the file between the check and the write.
    async put(key, body, { ifMatch, ifNew } = {}) {
      if (ifNew && fs.existsSync(file(key))) return false;
      if (ifMatch && (!fs.existsSync(file(key)) || etagOf(fs.readFileSync(file(key))) !== ifMatch)) return false;
      fs.mkdirSync(path.dirname(file(key)), { recursive: true });
      fs.writeFileSync(`${file(key)}.new`, body);
      fs.renameSync(`${file(key)}.new`, file(key));
      return true;
    },

    async delete(key) {
      fs.rmSync(file(key), { force: true });
    },

    async list(prefix) {
      if (!fs.existsSync(file(prefix))) return [];
      const inside = fs.readdirSync(file(prefix), { recursive: true, withFileTypes: true }); // folders within it too, like R2
      return inside
        .filter((entry) => entry.isFile() && !entry.name.endsWith('.new'))
        .map((entry) => prefix + path.relative(file(prefix), path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
    },

    async startUpload() {
      const uploadId = crypto.randomUUID();
      fs.mkdirSync(uploadDir(uploadId), { recursive: true });
      return uploadId;
    },

    partUrl: async (key, uploadId, partNumber) => `/api/uploads/parts/${uploadId}/${partNumber}`,
    partPath: (uploadId, partNumber) => path.join(uploadDir(uploadId), String(partNumber)),
    hasUpload: (uploadId) => fs.existsSync(uploadDir(uploadId)),

    async finishUpload(key, uploadId, size) {
      if (!fs.existsSync(uploadDir(uploadId))) return false;
      const parts = fs.readdirSync(uploadDir(uploadId)).filter((n) => /^\d+$/.test(n)).sort((a, b) => a - b);
      const paths = parts.map((n) => store.partPath(uploadId, n));
      if (paths.reduce((sum, p) => sum + fs.statSync(p).size, 0) !== size) return false;
      fs.mkdirSync(path.dirname(file(key)), { recursive: true });
      const [first, ...rest] = paths;
      for (const part of rest) await fs.promises.appendFile(first, await fs.promises.readFile(part));
      fs.renameSync(first, file(key));
      fs.rmSync(uploadDir(uploadId), { recursive: true, force: true });
      return true;
    },

    async abortUpload(key, uploadId) {
      fs.rmSync(uploadDir(uploadId), { recursive: true, force: true });
    },

    async readRange(key, start, end) {
      const handle = await fs.promises.open(file(key));
      try {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(end - start), 0, end - start, start);
        return buffer.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    },
  };
  return store;
}

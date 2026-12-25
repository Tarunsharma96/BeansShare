// Checks the R2 settings in .env against the real bucket, using small temporary files.
import crypto from 'node:crypto';
import { config } from '../lib/config.js';
import { createR2Store } from '../lib/store-r2.js';

if (!config.r2 || config.missing.length) {
  console.log(`Add these to .env first: ${config.missing.join(', ') || 'the four R2_ settings'}`);
  process.exit(1);
}
const store = createR2Store(config.r2);
const prefix = `check-${crypto.randomUUID()}/`;
const origins = ['http://localhost:3000', ...(config.publicUrl ? [config.publicUrl] : [])];
let failed = false;

async function step(name, run) {
  try {
    const problem = await run();
    if (problem) throw new Error(problem);
    console.log(`OK      ${name}`);
  } catch (err) {
    failed = true;
    console.log(`FAILED  ${name}: ${err.message}`);
  }
}

await step('Save, read and list', async () => {
  await store.put(`${prefix}a`, Buffer.from('one'));
  if ((await store.get(`${prefix}a`))?.body.toString() !== 'one') return 'the file came back different';
  if ((await store.list(prefix)).length !== 1) return 'the file is missing from the list';
});
await step('Refuse to overwrite newer changes', async () => {
  const { etag } = await store.get(`${prefix}a`);
  if (!(await store.put(`${prefix}a`, Buffer.from('two'), { ifMatch: etag }))) return 'a valid change was refused';
  if (await store.put(`${prefix}a`, Buffer.from('three'), { ifMatch: etag })) return 'an outdated change was accepted';
  if (await store.put(`${prefix}a`, Buffer.from('four'), { ifNew: true })) return 'an existing file was replaced';
});
await step('Upload in parts and download with a file name', async () => {
  const key = `${prefix}b`;
  const file = crypto.randomBytes(5 * 1024 * 1024 + 1000);
  const uploadId = await store.startUpload(key, { type: 'application/octet-stream', disposition: 'attachment' });
  try {
    for (const [i, part] of [file.subarray(0, 5 * 1024 * 1024), file.subarray(5 * 1024 * 1024)].entries()) {
      const res = await fetch(await store.partUrl(key, uploadId, i + 1), { method: 'PUT', body: part });
      if (!res.ok) return `part ${i + 1} was refused with error ${res.status}`;
    }
    if (!(await store.finishUpload(key, uploadId, file.length))) return 'the parts did not add up';
  } catch (err) {
    await store.abortUpload(key, uploadId).catch(() => {});
    throw err;
  }
  const res = await fetch(await store.downloadUrl(key, { type: 'text/x-check', disposition: 'attachment; filename="check.apk"' }));
  if (!Buffer.from(await res.arrayBuffer()).equals(file)) return 'the download came back different';
  if (!res.headers.get('content-disposition')?.includes('check.apk')) return 'the file name was ignored';
});
for (const origin of origins) {
  await step(`Browser uploads from ${origin}`, async () => {
    const res = await fetch(`${config.r2.endpoint}/${config.r2.bucket}/${prefix}c`, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' },
    });
    if (![origin, '*'].includes(res.headers.get('access-control-allow-origin'))) return 'add this address to the bucket’s CORS policy';
  });
}
await step('Delete', async () => {
  for (const key of await store.list(prefix)) await store.delete(key);
});
console.log(failed ? '\nSomething needs fixing before you deploy.' : '\nR2 is ready.');
process.exitCode = failed ? 1 : 0;

import { AwsClient } from 'aws4fetch';

const PART_URL_SECONDS = 12 * 60 * 60; // long enough for 500 MB on a slow connection
const DOWNLOAD_URL_SECONDS = 60 * 60;

const unescapeXml = (text) =>
  text.replace(/&(lt|gt|quot|apos|amp|#(\d+)|#x([\da-f]+));/gi, (_, name, dec, hex) =>
    dec || hex ? String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16)) : { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[name]);
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'g'))].map((m) => m[1]);
const tag = (xml, name) => (tags(xml, name)[0] === undefined ? null : unescapeXml(tags(xml, name)[0]));

/** Keeps files in Cloudflare R2 through its S3-compatible API. */
export function createR2Store({ endpoint, bucket, accessKeyId, secretAccessKey }) {
  const client = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto', retries: 3 });

  const address = (key, query = {}) => {
    const url = new URL(`${endpoint}/${bucket}${key ? `/${key}` : ''}`);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    return url;
  };

  async function request(method, key, { query, headers, body, allow = [] } = {}) {
    const res = await client.fetch(address(key, query), { method, headers, body });
    if (res.ok || allow.includes(res.status)) return res;
    const text = await res.text();
    throw new Error(`R2 ${method} ${key || 'bucket'} failed: ${res.status} ${tag(text, 'Code') ?? ''}`);
  }

  async function presign(method, key, query, seconds) {
    const url = address(key, { ...query, 'X-Amz-Expires': seconds });
    return (await client.sign(url, { method, aws: { signQuery: true } })).url;
  }

  const store = {
    origin: endpoint,

    async get(key) {
      const res = await request('GET', key, { allow: [404] });
      if (res.status === 404) {
        await res.body?.cancel();
        return null;
      }
      return { body: Buffer.from(await res.arrayBuffer()), etag: res.headers.get('etag') };
    },

    /** Returns false if someone else changed the object since `ifMatch`, or made it first when it has to be `ifNew`. */
    async put(key, body, { ifMatch, ifNew } = {}) {
      const headers = ifMatch ? { 'If-Match': ifMatch } : ifNew ? { 'If-None-Match': '*' } : {};
      const res = await request('PUT', key, { body, headers, allow: ifMatch || ifNew ? [404, 409, 412] : [] });
      await res.arrayBuffer();
      return res.ok;
    },

    async delete(key) {
      await (await request('DELETE', key, { allow: [404] })).arrayBuffer();
    },

    async list(prefix) {
      const keys = [];
      let token;
      do {
        const query = { 'list-type': '2', prefix, ...(token && { 'continuation-token': token }) };
        const xml = await (await request('GET', '', { query })).text();
        keys.push(...tags(xml, 'Key').map(unescapeXml));
        token = tag(xml, 'NextContinuationToken');
      } while (token);
      return keys;
    },

    async startUpload(key, { type, disposition }) {
      const res = await request('POST', key, { query: { uploads: '' }, headers: { 'Content-Type': type, 'Content-Disposition': disposition } });
      return tag(await res.text(), 'UploadId');
    },

    partUrl: (key, uploadId, partNumber) => presign('PUT', key, { partNumber, uploadId }, PART_URL_SECONDS),

    /** Joins the uploaded parts, or returns false if they don't add up to `size`. */
    async finishUpload(key, uploadId, size) {
      const parts = [];
      let marker;
      do {
        const query = { uploadId, ...(marker && { 'part-number-marker': marker }) };
        const xml = await (await request('GET', key, { query })).text();
        for (const part of tags(xml, 'Part')) {
          parts.push({ number: Number(tag(part, 'PartNumber')), etag: tag(part, 'ETag'), size: Number(tag(part, 'Size')) });
        }
        marker = tag(xml, 'IsTruncated') === 'true' ? tag(xml, 'NextPartNumberMarker') : null;
      } while (marker);
      if (parts.reduce((sum, part) => sum + part.size, 0) !== size) return false;
      const list = parts.map((p) => `<Part><PartNumber>${p.number}</PartNumber><ETag>${p.etag}</ETag></Part>`).join('');
      const res = await request('POST', key, { query: { uploadId }, body: `<CompleteMultipartUpload>${list}</CompleteMultipartUpload>` });
      const xml = await res.text();
      // S3 can report a failure inside a 200 response.
      if (xml.includes('<Error>')) throw new Error(`R2 could not join the upload: ${tag(xml, 'Code')}`);
      return true;
    },

    async abortUpload(key, uploadId) {
      await (await request('DELETE', key, { query: { uploadId }, allow: [404] })).arrayBuffer();
    },

    /** Reads bytes start (inclusive) to end (exclusive). */
    async readRange(key, start, end) {
      const res = await request('GET', key, { headers: { Range: `bytes=${start}-${end - 1}` } });
      return Buffer.from(await res.arrayBuffer());
    },

    downloadUrl: (key, { type, disposition }) =>
      presign('GET', key, { 'response-content-type': type, 'response-content-disposition': disposition }, DOWNLOAD_URL_SECONDS),
  };
  return store;
}

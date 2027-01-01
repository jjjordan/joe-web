import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { AwsClient } from 'aws4fetch';

import { encodePath } from './downloads.js';

const CONCURRENCY = 8;
const CONFIG = new URL('../data/downloads.config.json', import.meta.url);

const CONTENT_TYPES = {
    exe: 'application/vnd.microsoft.portable-executable',
    gz: 'application/gzip',
    md: 'text/markdown; charset=utf-8',
    msi: 'application/x-msi',
    zip: 'application/zip',
};

// Connects to the bucket in data/downloads.config.json, with credentials from
// the environment.
export async function connectFromEnv(env = process.env) {
    const bucket = env.R2_BUCKET || JSON.parse(await fs.readFile(CONFIG, 'utf8')).bucket;
    const account = env.CLOUDFLARE_ACCOUNT_ID;
    const endpoint = env.R2_ENDPOINT || (account && `https://${account}.r2.cloudflarestorage.com`);

    const missing = Object.entries({
        CLOUDFLARE_ACCOUNT_ID: endpoint,
        R2_ACCESS_KEY_ID: env.R2_ACCESS_KEY_ID,
        R2_SECRET_ACCESS_KEY: env.R2_SECRET_ACCESS_KEY,
    }).filter(([, value]) => !value).map(([name]) => name);

    if (missing.length) {
        throw new Error(`Can't access R2, missing: ${missing.join(', ')}`);
    }

    return connect({ endpoint, bucket, accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY });
}

export function connect({ endpoint, bucket, accessKeyId, secretAccessKey }) {
    const client = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto' });
    const base = `${endpoint}/${bucket}`;

    async function request(url, init) {
        const res = await client.fetch(url, init);
        if (!res.ok) {
            throw new Error(`${init?.method || 'GET'} ${url} failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
        }
        return res;
    }

    return {
        async list() {
            const objects = [];
            let token = null;

            do {
                const url = new URL(base);
                url.searchParams.set('list-type', '2');
                if (token) {
                    url.searchParams.set('continuation-token', token);
                }
                const page = parseListing(await (await request(url)).text());
                objects.push(...page.objects);
                token = page.next;
            } while (token);

            return objects;
        },
        // Listings don't include custom metadata, so it takes a HEAD per object.
        head: async (key) => (await request(`${base}/${encodePath(key)}`, { method: 'HEAD' })).headers,
        get: async (key) => Buffer.from(await (await request(`${base}/${encodePath(key)}`)).arrayBuffer()),
        // Records the file's time like rclone does.
        put: (key, body, { md5, modified }) => request(`${base}/${encodePath(key)}`, {
            method: 'PUT',
            body,
            headers: {
                'content-type': CONTENT_TYPES[key.split('.').pop().toLowerCase()] || 'application/octet-stream',
                'content-md5': Buffer.from(md5, 'hex').toString('base64'),
                'x-amz-meta-mtime': String(modified.getTime() / 1000),
            },
        }),
    };
}

const ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

function decodeXml(s) {
    return s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (match, hex, dec, name) => {
        if (hex) return String.fromCodePoint(parseInt(hex, 16));
        if (dec) return String.fromCodePoint(parseInt(dec, 10));
        return ENTITIES[name] ?? match;
    });
}

function element(xml, name) {
    const match = xml.match(new RegExp(`<${name}>([^]*?)</${name}>`));
    return match && decodeXml(match[1]);
}

export function parseListing(xml) {
    const objects = [...xml.matchAll(/<Contents>([^]*?)<\/Contents>/g)].map(([, object]) => ({
        key: element(object, 'Key'),
        size: Number(element(object, 'Size')),
        lastModified: element(object, 'LastModified'),
        etag: element(object, 'ETag').replaceAll('"', ''),
    }));

    return {
        objects,
        next: element(xml, 'IsTruncated') === 'true' ? element(xml, 'NextContinuationToken') : null,
    };
}

// rclone records the original file time as epoch seconds (possibly fractional)
// in the `mtime` metadata. Fall back on the upload date without it.
export function modifiedTime(mtime, lastModified) {
    const seconds = Math.floor(Number(mtime));
    let date = new Date(seconds > 0 ? seconds * 1000 : NaN);
    if (isNaN(date)) {
        date = new Date(Math.floor(Date.parse(lastModified) / 1000) * 1000);
    }
    return date.toISOString().replace('.000Z', 'Z');
}

// Upload tools may create empty objects to stand for folders, named like the
// folder either with or without a trailing slash.
function withoutFolders(objects) {
    const folders = new Set();
    for (const { key } of objects) {
        for (let i = key.indexOf('/'); i >= 0; i = key.indexOf('/', i + 1)) {
            folders.add(key.slice(0, i));
        }
    }
    return objects.filter(({ key, size }) => !key.endsWith('/') && !(size === 0 && folders.has(key)));
}

// Builds the file index from the bucket. Only downloads the files that aren't
// already in `previous`, which it needs to do to hash them.
export async function buildIndex(bucket, previous = []) {
    const known = new Map(previous.map(file => [file.path, file]));
    const objects = withoutFolders(await bucket.list());

    if (!objects.length) {
        throw new Error('The bucket is empty, refusing to write an empty index.');
    }

    const files = [];
    const queue = [...objects];

    async function worker() {
        for (let object; (object = queue.shift());) {
            const headers = await bucket.head(object.key);
            files.push({
                path: object.key,
                size: object.size,
                modified: modifiedTime(headers.get('x-amz-meta-mtime'), object.lastModified),
                ...await contentInfo(object, known.get(object.key)),
            });
        }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    return sortIndex(files);

    async function contentInfo(object, old) {
        const isReadme = /(^|\/)readme\.md$/i.test(object.key);

        if (old && old.size === object.size && (old.etag ?? old.md5) === object.etag && (!isReadme || old.text)) {
            const { md5, sha1, sha256, etag, text } = old;
            return { md5, sha1, sha256, ...(etag && { etag }), ...(text && { text }) };
        }

        const body = await bucket.get(object.key);
        const hash = (algorithm) => createHash(algorithm).update(body).digest('hex');
        const md5 = hash('md5');

        // The ETag is the MD5, except for multipart uploads where it's "<hash>-<parts>".
        const multipart = object.etag.includes('-');
        if (body.length !== object.size || (!multipart && object.etag !== md5)) {
            throw new Error(`${object.key} doesn't match its listing, was it replaced during the sync?`);
        }

        return {
            md5,
            sha1: hash('sha1'),
            sha256: hash('sha256'),
            ...(multipart && { etag: object.etag }),
            ...(isReadme && { text: body.toString('utf8') }),
        };
    }
}

// Keeps diffs of the committed index readable.
export function sortIndex(files) {
    return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

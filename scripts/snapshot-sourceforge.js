// Records SourceForge's all-time download counts in
// data/sourceforge-downloads.json, which our own counts are added to.
//
// With --seed-index it also writes data/files.json from SourceForge's listing,
// for working on the site before the R2 bucket is available.

import fs from 'node:fs/promises';

import { encodePath } from '../lib/downloads.js';
import { sortIndex } from '../lib/r2.js';

const PROJECT = 'https://sourceforge.net/projects/joe-editor';
const DATA = new URL('../data/', import.meta.url);

async function get(url) {
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`GET ${url} failed: ${res.status}`);
    }
    return res.text();
}

async function save(name, value) {
    await fs.writeFile(new URL(name, DATA), JSON.stringify(value, null, 2) + '\n');
}

// Every folder page embeds its contents as JSON.
const found = [];
const queue = [''];
for (let path; (path = queue.shift()) !== undefined;) {
    const html = await get(`${PROJECT}/files/${path ? encodePath(path) + '/' : ''}`);
    const embedded = html.match(/net\.sf\.files = (\{.*\});$/m);
    if (!embedded) {
        throw new Error(`No file listing found for "${path}", did SourceForge change its pages?`);
    }
    for (const entry of Object.values(JSON.parse(embedded[1]))) {
        if (entry.type === 'd') {
            queue.push(entry.full_path);
        } else {
            found.push(entry);
        }
    }
}

found.sort((a, b) => (a.full_path < b.full_path ? -1 : 1));
await save('sourceforge-downloads.json', {
    asOf: new Date().toISOString().slice(0, 10),
    downloads: found.map(({ full_path: path, sha256, downloads }) => ({ path, sha256, downloads })),
});
console.log(`Saved download counts for ${found.length} files.`);

if (process.argv.includes('--seed-index')) {
    // Exact sizes and times are only in the RSS feed, which has at most 100 files.
    const feed = new Map();
    for (const [, item] of (await get(`${PROJECT}/rss?path=/&limit=100`)).matchAll(/<item>([^]*?)<\/item>/g)) {
        feed.set(item.match(/<title><!\[CDATA\[\/(.*?)\]\]>/)[1], {
            size: Number(item.match(/filesize="(\d+)"/)[1]),
            modified: new Date(item.match(/<pubDate>(.*?)<\/pubDate>/)[1]).toISOString().replace('.000Z', 'Z'),
        });
    }

    const files = [];
    for (const { full_path: path, md5, sha1, sha256 } of found) {
        if (!feed.has(path)) {
            throw new Error(`${path} is missing from the RSS feed.`);
        }
        const text = /(^|\/)readme\.md$/i.test(path) && await get(`${PROJECT}/files/${encodePath(path)}/download`);
        files.push({ path, ...feed.get(path), md5, sha1, sha256, ...(text && { text }) });
    }

    await save('files.json', sortIndex(files));
    console.log(`Seeded the index with ${files.length} files.`);
}

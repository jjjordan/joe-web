// Indexes the R2 bucket into data/files.json, which the site is built from.
// See "Downloads" in README.md for the credentials it needs.

import fs from 'node:fs/promises';

import { matchSourceforge } from '../lib/downloads.js';
import { buildIndex, connect } from '../lib/r2.js';

const INDEX = new URL('../data/files.json', import.meta.url);
const SNAPSHOT = new URL('../data/sourceforge-downloads.json', import.meta.url);
const CONFIG = new URL('../data/downloads.config.json', import.meta.url);

const env = process.env;
const bucket = env.R2_BUCKET || JSON.parse(await fs.readFile(CONFIG, 'utf8')).bucket;
const account = env.CLOUDFLARE_ACCOUNT_ID;
const endpoint = env.R2_ENDPOINT || (account && `https://${account}.r2.cloudflarestorage.com`);

const missing = Object.entries({
    'bucket (in data/downloads.config.json)': bucket,
    CLOUDFLARE_ACCOUNT_ID: endpoint,
    R2_ACCESS_KEY_ID: env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: env.R2_SECRET_ACCESS_KEY,
}).filter(([, value]) => !value).map(([name]) => name);

if (missing.length) {
    console.error(`Can't sync files, missing: ${missing.join(', ')}`);
    process.exit(1);
}

const previous = JSON.parse(await fs.readFile(INDEX, 'utf8'));
const files = await buildIndex(connect({
    endpoint,
    bucket,
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
}), previous);

await fs.writeFile(INDEX, JSON.stringify(files, null, 2) + '\n');

const before = new Map(previous.map(file => [file.path, JSON.stringify(file)]));
for (const file of files) {
    if (!before.has(file.path)) {
        console.log(`added    ${file.path}`);
    } else if (before.get(file.path) !== JSON.stringify(file)) {
        console.log(`changed  ${file.path}`);
    }
    before.delete(file.path);
}
for (const path of before.keys()) {
    console.log(`removed  ${path}`);
}
console.log(`Indexed ${files.length} files.`);

const { unmatched } = matchSourceforge(files, JSON.parse(await fs.readFile(SNAPSHOT, 'utf8')));
if (unmatched.length) {
    console.log(`\nNot in the bucket, so their SourceForge downloads aren't shown:`);
    for (const { path, downloads } of unmatched) {
        console.log(`${String(downloads).padStart(8)}  ${path}`);
    }
}

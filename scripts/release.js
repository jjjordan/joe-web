// Publishes a release: uploads its files to R2 and SourceForge, and adds it to
// versions.yml and the file index. See "Release management" in README.md.
//
// It can be run again if something fails, and skips what's already done.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import git from 'isomorphic-git';
import http from 'isomorphic-git/http/node';

import { formatSize } from '../lib/downloads.js';
import { REMOTE } from '../lib/gitutils.js';
import { addToVersions, planRelease } from '../lib/release.js';
import { connectFromEnv } from '../lib/r2.js';

const ROOT = new URL('..', import.meta.url);
const VERSIONS = new URL('versions.yml', ROOT);
const SOURCEFORGE = 'frs.sourceforge.net:/home/frs/project/joe-editor/';
const USAGE = `Usage: npm run release -- [options] <version> <joe-VERSION.tar.gz | windows folder>

  --date YYYY-MM-DD   Release date, instead of today
  --no-sourceforge    Don't upload to SourceForge`;

function today() {
    const now = new Date();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}

function listFolder(folder) {
    return fs.readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile() && !/^(\.|Thumbs\.db$|desktop\.ini$)/i.test(entry.name))
        .map(entry => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
        .sort();
}

async function main() {
    const { values: options, positionals } = parseArgs({
        allowPositionals: true,
        allowNegative: true,
        options: { date: { type: 'string' }, sourceforge: { type: 'boolean', default: true } },
    });
    if (positionals.length !== 2) {
        throw new Error(USAGE);
    }
    const [version, source] = positionals;
    const date = options.date ?? today();
    if (!/^\d{4}-\d\d-\d\d$/.test(date)) {
        throw new Error(`"${date}" isn't a date like 2026-04-23.`);
    }

    // npm runs scripts from the project folder, not from where it was called.
    const location = path.resolve(process.env.INIT_CWD || '.', source);
    const isFolder = fs.statSync(location).isDirectory();
    const folder = isFolder ? location : path.dirname(location);
    const plan = planRelease(version, isFolder ? 'windows' : 'unix', isFolder ? listFolder(folder) : [path.basename(location)]);

    const user = process.env.SFUSER;
    if (options.sourceforge && !user) {
        throw new Error('Set SFUSER to your SourceForge user name, or use --no-sourceforge.');
    }

    // The site gets the manual and release notes from the tag.
    const tags = await git.listServerRefs({ http, url: REMOTE, prefix: 'refs/tags/releases/' });
    if (!tags.some(({ ref }) => ref === `refs/tags/${plan.tag}`)) {
        throw new Error(`The JOE repository has no "${plan.tag}" tag, push it first.`);
    }

    const bucket = await connectFromEnv();
    const published = new Map((await bucket.list()).map(object => [object.key, object.etag]));
    for (const file of plan.files) {
        file.local = path.join(folder, file.name);
        file.body = fs.readFileSync(file.local);
        file.md5 = createHash('md5').update(file.body).digest('hex');
        file.done = published.get(file.r2) === file.md5;
        if (published.has(file.r2) && !file.done) {
            throw new Error(`${file.r2} is already published with different contents.`);
        }
    }

    const oldVersions = fs.readFileSync(VERSIONS, 'utf8');
    const newVersions = addToVersions(oldVersions, plan, date);

    console.log(`\nJOE ${version} for ${isFolder ? 'Windows' : 'Unix (source)'}, tag ${plan.tag}\n`);
    for (const { r2, body, done } of plan.files) {
        console.log(`  ${formatSize(body.length).padStart(9)}  ${r2}${done ? '  (already on R2)' : ''}`);
    }
    console.log(`\nversions.yml: ${newVersions === oldVersions ? 'already has this release' : `release date ${date}`}`);
    console.log(`SourceForge:  ${options.sourceforge ? `upload as ${user}` : 'skipped'}\n`);

    const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await prompt.question('Publish these files? [y/N] ');
    prompt.close();
    if (!/^y(es)?$/i.test(answer.trim())) {
        console.log('Nothing was changed.');
        return;
    }

    for (const file of plan.files.filter(({ done }) => !done)) {
        console.log(`Uploading ${file.r2}`);
        await bucket.put(file.r2, file.body, { md5: file.md5, modified: fs.statSync(file.local).mtime });
    }

    run(process.execPath, ['scripts/sync-files.js'], 'Updating the file index failed');
    fs.writeFileSync(VERSIONS, newVersions);

    if (options.sourceforge) {
        uploadToSourceforge(plan.files, user);
    }

    console.log(`
JOE ${version} is uploaded, but not on the site yet. Preview it with "npm run dev", then publish it with:

  git commit -m "Release JOE ${version}${isFolder ? ' for Windows' : ''}" versions.yml data/files.json
  git push`);
}

function run(command, args, message) {
    const { status, error } = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' });
    if (error || status !== 0) {
        throw new Error(`${message}${error ? `: ${error.message}` : ''}. Run the same command again to retry.`);
    }
}

// Lays the files out like on SourceForge so that rsync creates the folders.
function uploadToSourceforge(files, user) {
    const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'joe-release-'));
    try {
        for (const file of files) {
            const target = path.join(staging, file.sourceforge);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.symlinkSync(file.local, target);
        }
        console.log(`\nUploading to SourceForge as ${user}`);
        run('rsync', ['-rtLvO', `${staging}/`, `${user}@${SOURCEFORGE}`], 'Everything else is done, but uploading to SourceForge failed');
    } finally {
        fs.rmSync(staging, { recursive: true });
    }
}

try {
    await main();
} catch (err) {
    console.error(`\n${err.message}`);
    process.exitCode = 1;
}

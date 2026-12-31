// Creates the download counter's D1 database and adds it to wrangler.toml.
// Safe to run again: it only does what's missing, and never drops any data.
//
// Log in first with `npx wrangler login`, or set CLOUDFLARE_API_TOKEN.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const CONFIG = new URL('../wrangler.toml', import.meta.url);
const NAME = 'joe-downloads';

function wrangler(args, { capture = false } = {}) {
    const { status, stdout, error } = spawnSync('npx', ['--yes', 'wrangler', ...args], {
        cwd: new URL('..', import.meta.url),
        stdio: ['inherit', capture ? 'pipe' : 'inherit', 'inherit'],
        encoding: 'utf8',
    });
    if (error || status !== 0) {
        console.error(`\nwrangler ${args.join(' ')} failed${error ? `: ${error.message}` : ''}`);
        process.exit(1);
    }
    return stdout;
}

function findDatabase() {
    const output = wrangler(['d1', 'list', '--json'], { capture: true });
    // Skip any notices printed ahead of the JSON.
    return JSON.parse(output.slice(output.search(/^\[/m))).find(db => db.name === NAME);
}

const config = fs.readFileSync(CONFIG, 'utf8');

if (/^database_id\s*=/m.test(config)) {
    console.log('wrangler.toml already has the database.');
} else {
    let database = findDatabase();
    if (!database) {
        wrangler(['d1', 'create', NAME]);
        database = findDatabase();
    }

    fs.writeFileSync(CONFIG, `${config.trimEnd()}

# Download counts, see db/schema.sql
[[d1_databases]]
binding = "DB"
database_name = "${NAME}"
database_id = "${database.uuid}"
`);
    console.log(`Added database ${database.uuid} to wrangler.toml.`);
}

wrangler(['d1', 'execute', NAME, '--remote', '--file', 'db/schema.sql', '--yes']);
console.log('\nDone. Commit wrangler.toml if it changed, the next deploy from main will count downloads.');

import * as fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as path from 'node:path';
import * as yaml from 'js-yaml';

import { makeLinker } from '../../lib/downloads.js';

const FILENAME = '../../versions.yml';
const DATA = '../../data';

function vcmp(x, y) {
    var xparts = x.split(".");
    var yparts = y.split(".");

    for (var i = 0; i < Math.min(xparts.length, yparts.length); i++) {
        if (parseInt(xparts[i]) < parseInt(yparts[i])) {
            return -1;
        } else if (parseInt(xparts[i]) > parseInt(yparts[i])) {
            return 1;
        }
    }

    if (x.length < y.length) {
        return -1;
    } else if (x.length > y.length) {
        return 1;
    } else {
        return 0;
    }
}

// Replaces the paths of the downloads in versions.yml with links to them.
async function linkDownloads(versionInfo, dataDir) {
    const read = async name => JSON.parse(await fs.readFile(path.join(dataDir, name), 'utf8'));
    const files = (await read('files.json')).map(file => file.path);
    const linkFor = makeLinker(await read('downloads.config.json'), { direct: !!process.env.DIRECT_DOWNLOADS });

    for (const [version, { downloads }] of Object.entries(versionInfo)) {
        for (const [name, target] of Object.entries(downloads)) {
            const exists = target.endsWith('/') ? files.some(file => file.startsWith(target)) : files.includes(target);
            if (!exists) {
                throw new Error(`versions.yml: "${target}" (${version} ${name}) isn't in data/files.json. Upload it to R2, then run "npm run sync-files".`);
            }
            downloads[name] = linkFor(target);
        }
    }
}

export default async function() {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const file = path.resolve(dir, FILENAME);
    var versionInfo = yaml.load(await fs.readFile(file, 'utf8'));

    await linkDownloads(versionInfo, path.resolve(dir, DATA));

    var versions = Object.keys(versionInfo);
    versions.sort(vcmp);
    versions.reverse();

    let version = {};
    version.versions = versions;
    version.info = versionInfo;
    version.latest = versions[0];

    version.hasWindows = function(v) {
        return this.info[v].git && this.info[v].git.windows;
    };

    version.hasUnix = function(v) {
        return this.info[v].git && this.info[v].git.unix;
    };

    version.newerWindows = function(v) {
        /* Find a Windows release newer than this one */
        for (var i = versions.length - 1; i >= 0; i--) {
            if (vcmp(versions[i], v) > 0 && version.hasWindows(versions[i])) {
                return versions[i];
            }
        }
    };

    for (var i = 0; i < versions.length; i++) {
        if (version.hasUnix(versions[i])) {
            version.latestUnix = versions[i];
            break;
        }
    }

    for (var i = 0; i < versions.length; i++) {
        if (version.hasWindows(versions[i])) {
            version.latestWindows = versions[i];
            break;
        }
    }

    return version;
}

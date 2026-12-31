import fs from 'node:fs/promises';

import { buildFolders, downloadUrl, encodePath, matchSourceforge } from '../../lib/downloads.js';

const DATA = new URL('../../data/', import.meta.url);

async function read(name) {
    return JSON.parse(await fs.readFile(new URL(name, DATA), 'utf8'));
}

export default async function() {
    const config = await read('downloads.config.json');
    const files = await read('files.json');
    const { totals } = matchSourceforge(files, await read('sourceforge-downloads.json'));

    // Hosts without Pages Functions can't count downloads, so link past them.
    const linkFor = process.env.DIRECT_DOWNLOADS
        ? path => downloadUrl(config, path)
        : path => `/download/${encodePath(path)}`;

    return buildFolders(files, { linkFor, totals });
}

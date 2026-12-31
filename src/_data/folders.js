import fs from 'node:fs/promises';

import { buildFolders, downloadUrl, encodePath } from '../../lib/downloads.js';

const DATA = new URL('../../data/', import.meta.url);

async function read(name) {
    return JSON.parse(await fs.readFile(new URL(name, DATA), 'utf8'));
}

export default async function() {
    const config = await read('downloads.config.json');
    const sourceforge = await read('sourceforge-downloads.json');

    // Hosts without Pages Functions can't count downloads, so link past them.
    const linkFor = process.env.DIRECT_DOWNLOADS
        ? path => downloadUrl(config, path)
        : path => `/download/${encodePath(path)}`;

    return buildFolders(await read('files.json'), { linkFor, totals: sourceforge.downloads });
}

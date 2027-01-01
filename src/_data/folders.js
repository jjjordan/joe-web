import fs from 'node:fs/promises';

import { buildFolders, makeLinker, matchSourceforge } from '../../lib/downloads.js';

const DATA = new URL('../../data/', import.meta.url);

async function read(name) {
    return JSON.parse(await fs.readFile(new URL(name, DATA), 'utf8'));
}

export default async function() {
    const config = await read('downloads.config.json');
    const files = await read('files.json');
    const { totals } = matchSourceforge(files, await read('sourceforge-downloads.json'));

    const linkFor = makeLinker(config, { direct: !!process.env.DIRECT_DOWNLOADS });

    return buildFolders(files, { linkFor, totals });
}

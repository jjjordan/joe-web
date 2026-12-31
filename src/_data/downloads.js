import fs from 'node:fs/promises';

const SNAPSHOT = new URL('../../data/sourceforge-downloads.json', import.meta.url);

export default async function() {
    return {
        live: !process.env.DIRECT_DOWNLOADS,
        sourceforgeAsOf: JSON.parse(await fs.readFile(SNAPSHOT, 'utf8')).asOf,
    };
}

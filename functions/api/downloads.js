// GET /api/downloads returns { "<path>": [all-time, last 7 days], ... } for
// every file. All-time includes the downloads from SourceForge.

import files from '../../data/files.json';
import sourceforge from '../../data/sourceforge-downloads.json';

const MAX_AGE = 5 * 60; // seconds

export async function onRequestGet({ request, env, waitUntil }) {
    const cache = caches.default;
    const cacheKey = new URL('/api/downloads', request.url).toString();

    const cached = await cache.match(cacheKey);
    if (cached) {
        return cached;
    }

    let totals, week;
    try {
        [totals, week] = (await env.DB.batch([
            env.DB.prepare('SELECT path, n FROM totals'),
            env.DB.prepare("SELECT path, SUM(n) AS n FROM daily WHERE day > date('now', '-7 days') GROUP BY path"),
        ])).map(({ results }) => new Map(results.map(row => [row.path, row.n])));
    } catch (err) {
        console.error(`Failed to read download counts: ${err.message}`);
        return Response.json({ error: 'Download counts are unavailable' }, {
            status: 503,
            headers: { 'cache-control': 'no-store' },
        });
    }

    const counts = Object.fromEntries(files.map(({ path }) => [
        path,
        [(sourceforge.downloads[path] || 0) + (totals.get(path) || 0), week.get(path) || 0],
    ]));

    const response = Response.json(counts, { headers: { 'cache-control': `public, max-age=${MAX_AGE}` } });
    waitUntil(cache.put(cacheKey, response.clone()));
    return response;
}

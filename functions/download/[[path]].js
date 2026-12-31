// GET /download/<path> counts a download and redirects to the file.

import config from '../../data/downloads.config.json';
import files from '../../data/files.json';
import { downloadUrl } from '../../lib/downloads.js';

const PREFIX = '/download/';
const paths = new Set(files.map(file => file.path));

export async function onRequest({ request, env, waitUntil }) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method not allowed\n', { status: 405, headers: { allow: 'GET, HEAD' } });
    }

    let path = null;
    try {
        path = decodeURIComponent(new URL(request.url).pathname.slice(PREFIX.length));
    } catch {
        // Malformed escape, falls through to the 404.
    }
    if (!paths.has(path)) {
        return new Response('File not found\n', { status: 404 });
    }

    if (isDownload(request)) {
        // Never let a counter problem get in the way of the download.
        waitUntil(count(env.DB, path).catch(err => console.error(`Failed to count ${path}: ${err.message}`)));
    }

    return new Response(null, {
        status: 302,
        headers: { location: downloadUrl(config, path), 'cache-control': 'no-store' },
    });
}

// Skips HEADs, browser prefetches, and the later pieces of resumed downloads.
function isDownload({ method, headers }) {
    const range = headers.get('range');
    return method === 'GET'
        && !/prefetch/.test(headers.get('sec-purpose') || '')
        && (!range || range.startsWith('bytes=0-'));
}

async function count(db, path) {
    await db.batch([
        db.prepare('INSERT INTO totals (path, n) VALUES (?, 1) ON CONFLICT DO UPDATE SET n = n + 1').bind(path),
        db.prepare("INSERT INTO daily (day, path, n) VALUES (date('now'), ?, 1) ON CONFLICT DO UPDATE SET n = n + 1").bind(path),
    ]);
}

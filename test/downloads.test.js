import test from 'node:test';
import assert from 'node:assert/strict';

import { buildFolders, downloadUrl, formatSize, makeLinker, matchSourceforge } from '../lib/downloads.js';
import { buildIndex, modifiedTime, parseListing } from '../lib/r2.js';

const UPLOADED = '2026-05-01T10:00:00.123Z';

test('folders list newest first, dated by their newest file', () => {
    const file = (path, modified) => ({ path, modified, size: 1 });
    const folders = buildFolders([
        file('old/a.txt', '2001-01-01T00:00:00Z'),
        file('new/deep/b.txt', '2020-01-01T00:00:00Z'),
        file('new/README.md', '2002-01-01T00:00:00Z'),
        file('z.txt', '2010-01-01T00:00:00Z'),
        file('b.txt', '2015-01-01T00:00:00Z'),
        file('a.txt', '2015-01-01T00:00:00Z'),
    ].map(f => (f.path.endsWith('.md') ? { ...f, text: 'hello' } : f)), {
        linkFor: path => `/download/${path}`,
        totals: { 'new/deep/b.txt': 5, 'new/README.md': 2, 'gone.txt': 100 },
    });
    const get = path => folders.find(f => f.path === path);

    assert.deepEqual(get('').folders.map(f => f.name), ['new', 'old']);
    assert.deepEqual(get('').files.map(f => f.name), ['a.txt', 'b.txt', 'z.txt']);
    assert.equal(get('new').modified, '2020-01-01T00:00:00Z');
    assert.equal(get('new').total, 7);
    assert.equal(get('').total, 7);
    assert.equal(get('new/deep').readme, 'hello');
    assert.equal(get('old').readme, null);
    assert.deepEqual(get('new/deep').breadcrumbs.map(b => b.name), ['Files', 'new', 'deep']);
});

test('SourceForge counts follow moved files', () => {
    const files = [
        { path: 'copy/same.gz', sha256: 'A' },
        { path: 'moved/renamed.gz', sha256: 'B' },
        { path: 'old/changed.gz', sha256: 'new' },
        { path: 'same.gz', sha256: 'A' },
    ];
    const { totals, unmatched } = matchSourceforge(files, {
        downloads: [
            { path: 'same.gz', sha256: 'A', downloads: 10 },
            { path: 'old/original.gz', sha256: 'B', downloads: 5 },
            { path: 'old/changed.gz', sha256: 'old', downloads: 3 },
        ],
    });
    assert.deepEqual(totals, { 'same.gz': 10, 'moved/renamed.gz': 5 });
    assert.deepEqual(unmatched.map(entry => entry.path), ['old/changed.gz']);
});

test('download URLs are escaped', () => {
    assert.equal(downloadUrl({ downloadUrl: 'https://f.example/{path}' }, "A b/c#$&+(1)'s.gz"), 'https://f.example/A%20b/c%23%24%26%2B%281%29%27s.gz');
});

test('links go through the counter unless direct', () => {
    const config = { downloadUrl: 'https://f.example/{path}' };
    assert.equal(makeLinker(config)('a b/c.gz'), '/download/a%20b/c.gz');
    assert.equal(makeLinker(config, { direct: true })('a b/c.gz'), 'https://f.example/a%20b/c.gz');
    assert.equal(makeLinker(config, { direct: true })('a b/'), '/files/a%20b/');
});

test('sizes', () => {
    assert.deepEqual([999, 1973683, 453971].map(formatSize), ['999 B', '2.0 MB', '454.0 kB']);
});

test('mtime metadata wins over the upload date when valid', () => {
    assert.equal(modifiedTime('1149561189', UPLOADED), '2006-06-06T02:33:09Z');
    assert.equal(modifiedTime('1149561189.987654321', UPLOADED), '2006-06-06T02:33:09Z');
    for (const bad of [null, '', 'yesterday', '0', '1e300']) {
        assert.equal(modifiedTime(bad, UPLOADED), '2026-05-01T10:00:00Z');
    }
});

test('listings are unescaped', () => {
    const { objects, next } = parseListing('<R><IsTruncated>true</IsTruncated><NextContinuationToken>a&amp;b</NextContinuationToken>'
        + '<Contents><Key>x &amp; &lt;y&gt; &#233;</Key><LastModified>d</LastModified><ETag>&quot;abc&quot;</ETag><Size>3</Size></Contents></R>');
    assert.deepEqual(objects, [{ key: 'x & <y> é', size: 3, lastModified: 'd', etag: 'abc' }]);
    assert.equal(next, 'a&b');
});

function fakeBucket(contents) {
    const fetched = [];
    return {
        fetched,
        list: async () => Object.entries(contents).map(([key, { body, etag }]) => ({ key, size: body.length, lastModified: UPLOADED, etag })),
        head: async () => new Headers(),
        get: async key => (fetched.push(key), Buffer.from(contents[key].body)),
    };
}

test('the index only downloads new or changed files', async () => {
    const hi = { body: 'hi', etag: '49f68a5c8493ec2c0bf489821c21fc3b' };
    const multipart = { body: 'hi', etag: 'abc-2' };
    const contents = { 'a.txt': hi, 'big.bin': multipart, 'README.md': hi, 'dir/': { body: '', etag: 'x' },
        'sub/dir/c.txt': hi, 'sub': { body: '', etag: 'x' }, 'sub/dir': { body: '', etag: 'x' } };

    const first = fakeBucket(contents);
    const index = await buildIndex(first);
    assert.deepEqual(index.map(f => f.path), ['README.md', 'a.txt', 'big.bin', 'sub/dir/c.txt']);
    assert.equal(index[0].text, 'hi');
    assert.equal(index[2].etag, 'abc-2');
    assert.equal(index[2].md5, hi.etag);
    assert.equal(first.fetched.length, 4);

    const second = fakeBucket(contents);
    assert.deepEqual(await buildIndex(second, index), index);
    assert.deepEqual(second.fetched, []);

    await assert.rejects(buildIndex(fakeBucket({ 'a.txt': { body: 'hi', etag: '0'.repeat(32) } })), /doesn't match/);
    await assert.rejects(buildIndex(fakeBucket({})), /empty/);
});

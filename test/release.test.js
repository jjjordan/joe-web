import test from 'node:test';
import assert from 'node:assert/strict';

import { addToVersions, planRelease } from '../lib/release.js';

const WINDOWS = ['Standalone/joe.exe', 'dbg/joewin-4.9-pdb.zip', 'joewin-4.9-src.zip', 'joewin-4.9.msi'];

const VERSIONS = `"4.8":
  release:
    unix: 2026-04-23
  downloads:
    unix: "sources/joe-4.8/joe-4.8.tar.gz"
  git:
    unix: "releases/joe-4.8"
`;

test('a source release goes first, and Windows is added to it later', () => {
    const unix = addToVersions(VERSIONS, planRelease('4.9', 'unix', ['joe-4.9.tar.gz']), '2027-02-01');
    assert.equal(unix, `"4.9":
  release:
    unix: 2027-02-01
  downloads:
    unix: "sources/joe-4.9/joe-4.9.tar.gz"
  git:
    unix: "releases/joe-4.9"
${VERSIONS}`);

    const plan = planRelease('4.9', 'windows', WINDOWS);
    const both = addToVersions(unix, plan, '2027-03-01');
    assert.equal(both, `"4.9":
  release:
    unix: 2027-02-01
    windows: 2027-03-01
  downloads:
    unix: "sources/joe-4.9/joe-4.9.tar.gz"
    windows: "binaries/windows/joe-4.9/joewin-4.9.msi"
    windowsSrc: "binaries/windows/joe-4.9/joewin-4.9-src.zip"
    windowsStandalone: "binaries/windows/joe-4.9/Standalone/"
  git:
    unix: "releases/joe-4.9"
    windows: "releases/joe-4.9-windows"
${VERSIONS}`);

    // Running it again keeps the original date.
    assert.equal(addToVersions(both, plan, '2027-04-01'), both);
});

test('files keep their place under the release', () => {
    const { files } = planRelease('4.9', 'windows', WINDOWS);
    assert.deepEqual(files[1], {
        name: 'dbg/joewin-4.9-pdb.zip',
        r2: 'binaries/windows/joe-4.9/dbg/joewin-4.9-pdb.zip',
        sourceforge: 'JOE for Windows/4.9/dbg/joewin-4.9-pdb.zip',
    });
});

test('incomplete or mismatched releases are refused', () => {
    assert.throws(() => planRelease('v4.9', 'unix', ['joe-4.9.tar.gz']), /version number/);
    assert.throws(() => planRelease('4.9', 'unix', ['joe-4.8.tar.gz']), /Expected one joe-4.9.tar.gz/);
    assert.throws(() => planRelease('4.9', 'windows', ['joewin-4.9.msi']), /source .zip, found none/);
    assert.throws(() => planRelease('4.9', 'windows', ['joewin-4.8.msi', 'joewin-4.9-src.zip']), /joewin-4.8.msi/);
});

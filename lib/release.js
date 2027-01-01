import YAML from 'yaml';

// Where each kind of release goes. SourceForge keeps its historical layout.
const KINDS = {
    unix: {
        r2: version => `sources/joe-${version}/`,
        sourceforge: version => `JOE sources/joe-${version}/`,
        tag: version => `releases/joe-${version}`,
    },
    windows: {
        r2: version => `binaries/windows/joe-${version}/`,
        sourceforge: version => `JOE for Windows/${version}/`,
        tag: version => `releases/joe-${version}-windows`,
    },
};

// Works out what to publish given the release's files, as paths relative to its
// folder. Throws if it doesn't look like a complete release.
export function planRelease(version, kind, names) {
    if (!/^\d+(\.\d+)+$/.test(version)) {
        throw new Error(`"${version}" doesn't look like a version number.`);
    }

    const { r2, sourceforge, tag } = KINDS[kind];
    const downloads = {};

    function only(what, matches) {
        if (matches.length !== 1) {
            throw new Error(`Expected one ${what}, found ${matches.length ? matches.join(', ') : 'none'}.`);
        }
        return r2(version) + matches[0];
    }

    if (kind === 'unix') {
        downloads.unix = only(`joe-${version}.tar.gz`, names.filter(name => name === `joe-${version}.tar.gz`));
    } else {
        const top = names.filter(name => !name.includes('/'));
        downloads.windows = only('.msi installer', top.filter(name => /\.msi$/i.test(name)));
        downloads.windowsSrc = only('source .zip', top.filter(name => /\bsrc\b.*\.zip$/i.test(name)));

        const standalone = names.find(name => /^standalone\//i.test(name));
        if (standalone) {
            downloads.windowsStandalone = r2(version) + standalone.slice(0, standalone.indexOf('/') + 1);
        }

        // Catches last release's files being left in the folder.
        const stale = top.filter(name => /\d+\.\d+/.test(name) && !name.includes(version));
        if (stale.length) {
            throw new Error(`These don't look like version ${version}: ${stale.join(', ')}`);
        }
    }

    return {
        version,
        kind,
        tag: tag(version),
        downloads,
        files: names.map(name => ({ name, r2: r2(version) + name, sourceforge: sourceforge(version) + name })),
    };
}

// Adds the release to the text of versions.yml, or returns it unchanged if it's
// already there.
export function addToVersions(text, { version, kind, tag, downloads }, date) {
    const doc = YAML.parseDocument(text);

    const quoted = value => {
        const node = doc.createNode(value);
        node.type = 'QUOTE_DOUBLE';
        return node;
    };

    if (doc.hasIn([version, 'git', kind])) {
        return text;
    }
    if (!doc.has(version)) {
        const entry = doc.createNode({ release: {}, downloads: {}, git: {} });
        doc.contents.items.unshift(doc.createPair(quoted(version), entry));
    }

    doc.setIn([version, 'release', kind], date);
    for (const [name, path] of Object.entries(downloads)) {
        doc.setIn([version, 'downloads', name], quoted(path));
    }
    doc.setIn([version, 'git', kind], quoted(tag));

    // Empty maps are created in {} style.
    for (const section of ['release', 'downloads', 'git']) {
        doc.getIn([version, section]).flow = false;
    }

    return doc.toString({ lineWidth: 0 });
}

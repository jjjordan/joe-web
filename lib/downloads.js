// Shared by the site build, the sync scripts and the Pages Functions, so this
// must not import any Node modules.

// encodeURIComponent leaves !'()* alone, but S3 signatures need them escaped.
function encodeSegment(segment) {
    return encodeURIComponent(segment).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

export function encodePath(path) {
    return path.split('/').map(encodeSegment).join('/');
}

// Where a file is actually served from.
export function downloadUrl(config, path) {
    return config.downloadUrl.replace('{path}', () => encodePath(path));
}

// Finds SourceForge's all-time downloads for the indexed files. Matches on
// content since files may have moved, crediting only one file if there are
// copies. Returns the totals by path, and the entries that aren't indexed.
export function matchSourceforge(files, { downloads }) {
    const totals = {};
    const unmatched = [];

    for (const entry of downloads) {
        const copies = files.filter(file => file.sha256 === entry.sha256);
        const match = copies.find(file => file.path === entry.path) || copies[0];
        if (match) {
            totals[match.path] = (totals[match.path] || 0) + entry.downloads;
        } else {
            unmatched.push(entry);
        }
    }

    return { totals, unmatched };
}

// Links to a file, or to its folder's page if the path ends in a slash. Hosts
// without Pages Functions can't count downloads, so `direct` links past them.
export function makeLinker(config, { direct = false } = {}) {
    return path => {
        if (path.endsWith('/')) {
            return `/files/${encodePath(path)}`;
        }
        return direct ? downloadUrl(config, path) : `/download/${encodePath(path)}`;
    };
}

function parentOf(path) {
    return path.slice(0, Math.max(path.lastIndexOf('/'), 0));
}

function baseName(path) {
    return path.slice(path.lastIndexOf('/') + 1);
}

function newestFirst(a, b) {
    return b.modified.localeCompare(a.modified) || a.name.localeCompare(b.name, 'en');
}

// Turns the flat file index into a list of folders, each with its sorted
// contents. `linkFor` maps a file path to an href, `totals` is path -> count.
export function buildFolders(files, { linkFor, totals = {} }) {
    const folders = new Map();

    function folder(path) {
        let f = folders.get(path);
        if (!f) {
            f = {
                path,
                name: baseName(path),
                href: path ? `/files/${encodePath(path)}/` : '/files/',
                parent: null,
                modified: '',
                total: 0,
                folders: [],
                files: [],
                readme: null,
            };
            folders.set(path, f);
            if (path) {
                f.parent = folder(parentOf(path));
                f.parent.folders.push(f);
            }
        }
        return f;
    }

    folder('');

    for (const file of files) {
        const total = totals[file.path] || 0;
        const parent = folder(parentOf(file.path));

        parent.files.push({ ...file, name: baseName(file.path), href: linkFor(file.path), total });
        if (file.text) {
            parent.readme = file.text;
        }

        // A folder is as new as the newest thing anywhere inside it.
        for (let f = parent; f; f = f.parent) {
            f.total += total;
            if (file.modified > f.modified) {
                f.modified = file.modified;
            }
        }
    }

    for (const f of folders.values()) {
        f.folders.sort(newestFirst);
        f.files.sort(newestFirst);

        f.breadcrumbs = [];
        for (let p = f; p; p = p.parent) {
            f.breadcrumbs.unshift({ name: p.name || 'Files', href: p.href });
        }

        // Like SourceForge, subfolders show the nearest README above them.
        for (let p = f; p && !f.readme; p = p.parent) {
            f.readme = p.readme;
        }
    }

    return [...folders.values()];
}

export function formatSize(bytes) {
    if (bytes < 1000) {
        return `${bytes} B`;
    }
    return bytes < 1e6 ? `${(bytes / 1e3).toFixed(1)} kB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

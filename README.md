# Joe's Own Editor website builder

This repository contains the code necessary to build a bootstrap based
website for [Joe's Own Editor](https://sf.net/p/joe-editor). It generates
html from templates, and uses markdown found in the JOE Git repository
to generate information for releases, copies of the manual, and more. The
important dependencies are:

* [11ty/Build Awesome](https://www.11ty.dev/) - Static-site generator
* [Bootstrap version 5.3.8](https://getbootstrap.com/) -
  Frontend framework
* [bootswatch](https://bootswatch.com/) - Bootstrap themes (`flatly`)
* [markdown-it](https://markdown-it.github.io/) - Markdown parser
* [ejs](http://ejs.co/) - Templating engine
* [tocbot](https://github.com/tscanlin/tocbot/) - For responsive tables
  of contents on manual, hacking, and install instructions pages.
* [isomorphic-git](https://isomorphic-git.org/) - Javascript Git
  implementation for reading files directly from the Git object store.
* [sass](https://sass-lang.com/) - CSS compiler

## Usage

### Pre-setup

Install [Node.js](https://nodejs.org/en/) with [nvm](https://github.com/creationix/nvm).

```sh
	% nvm install v25.6.0
```

### Regular maintenance

```sh
	# Install remote npm packages
	% npm install

	# Generate the site once
	% npm run build

	# Run a dev-server that watches files and builds automatically
	% npm run dev

	# Run a dev-server like above but listening on 0.0.0.0
	% npm run dev:public
```

The full output is written to `_site/` when built.  The JOE git repo is
cloned to a bare repo at `joe-git/` if it doesn't exist and periodically
pulled.  Markdowns are pulled from release tags in that repository.

## Release management

A release is published in two steps: the files go to R2 and SourceForge, and
then the site is updated to list them. One script does the uploads and the
changes to the site. It's the same for the source release and the Windows
version, which usually comes later:

```sh
	# Source: give it the tarball from "make dist"
	% npm run release -- 4.9 ../joe/joe-4.9.tar.gz

	# Windows: give it a folder with all of the files
	% npm run release -- 4.9 ../joewin-4.9/
```

Push the release's tag to the JOE repository first, `releases/joe-4.9` or
`releases/joe-4.9-windows`, since the site gets the manual and release notes
from it. The script then

1. checks the files and the tag, shows what it's going to upload, and asks
   before doing anything,
2. uploads the files to R2,
3. updates `data/files.json`, and adds the release to `versions.yml`,
4. uploads the files to SourceForge with `rsync`,
5. shows the commands to commit and push the changes, which publishes them.

Use `npm run dev` before the last step to preview the site. If something fails,
run the same command again and it will continue where it left off. It never
replaces a file that is already published on R2 with a different one.

The release is dated today unless `--date 2027-02-01` is given. Use
`--no-sourceforge` to skip SourceForge. Announcements, and choosing the default
download on SourceForge, still have to be done by hand.

### Windows files

The whole folder is uploaded as it is, so it should look like the previous
releases:

```
joewin-4.9.msi              Required, the installer
joewin-4.9-src.zip          Required, the source
Standalone/*.exe            Optional, linked as the standalone version
dbg/joewin-4.9-pdb.zip      Optional, as is anything else
```

### One-time setup

The script needs `rsync`, SSH access to SourceForge, and a `.env` file in this
folder. It's ignored by Git, and must never be committed:

```sh
CLOUDFLARE_ACCOUNT_ID=...
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
SFUSER=your-sourceforge-user
```

Create the key in the Cloudflare dashboard under R2's API tokens, with "Object
Read & Write" permission on only the `downloads` bucket. Each person should
have their own.

### By hand

`versions.yml` has the dates, paths on R2, and tags of each release. To do
without the script, upload the files, run `npm run sync-files`, and then add
the release there. The build fails if a download isn't in the index.

## Downloads

The pages under `/files/` are generated from `data/files.json`, an index of
the R2 bucket that holds the released files. It is committed so that the site
can be built without access to the bucket. Releases are added to it by the
release script. For anything else, upload the files with `rclone` (which keeps
their original dates in the `mtime` metadata), then update the index and commit
it:

```sh
	% npm run sync-files
```

This uses the same `.env` file as releases, but a token with "Object Read only"
permission is enough. Deploys from `main` also sync first, without committing, if the
`R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` repository secrets are set. To
list new files without a commit, run the "Publish site" workflow by hand.

`data/downloads.config.json` has the name of the bucket, and the public URL of
its files where `{path}` stands for the path of the file.

### Download counts

Links go to `/download/<path>`, a Cloudflare Pages Function that counts the
download in a D1 database and redirects to the file. `/api/downloads` returns
the counts, which the pages load when viewed. They include SourceForge's
all-time counts from `data/sourceforge-downloads.json`, matched by checksum
since the files may be organized differently there. To refresh those, run
`node scripts/snapshot-sourceforge.js`.

The database is set up once, see below. Previews don't have it so that they
don't affect the counts. Everything but the live counts works without it.

### Cloudflare setup

`wrangler.toml` has the settings of the Pages project, and replaces the ones
in the dashboard on each deploy. To create the database, add it to
`wrangler.toml` and create its tables:

```sh
	% npx wrangler login
	% npm run setup:cloudflare
```

Then commit `wrangler.toml`. The ID in it isn't a secret. This can be run again
safely, such as after adding a table to `db/schema.sql`.

The key for syncing from R2 has to be created in the dashboard, under R2's API
tokens. Then store it for the deploys, which prompts for the values:

```sh
	% gh secret set R2_ACCESS_KEY_ID
	% gh secret set R2_SECRET_ACCESS_KEY
```

### Moving files

Our own counts are stored by path, so adding files needs nothing special but
moving or renaming one restarts its count. (SourceForge's counts are matched by
checksum and follow the file.) If files have to move, deploy the new index and
then migrate the counts by running this for each file, with `npx wrangler d1 execute joe-downloads
--remote --file moved.sql`:

```sql
INSERT INTO totals (path, n) SELECT 'new/path', n FROM totals WHERE path = 'old/path'
  ON CONFLICT DO UPDATE SET n = n + excluded.n;
INSERT INTO daily (day, path, n) SELECT day, 'new/path', n FROM daily WHERE path = 'old/path'
  ON CONFLICT DO UPDATE SET n = n + excluded.n;
DELETE FROM totals WHERE path = 'old/path';
DELETE FROM daily WHERE path = 'old/path';
```

### Local development

`npm run dev` doesn't run the functions. Use `npm run dev:functions` to build
the site and serve it with them and a local database.

## Publishing to SourceForge

`./publish.sh` automates building the site and rsync'ing it to SourceForge.

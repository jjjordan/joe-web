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

The `versions.yml` file specifies releases, the paths of their downloads on R2,
and release tags. To add a release, upload its files and update the index as
described under "Downloads", add it to `versions.yml`, and then rerun
`npm run build` as above. The build fails if a download isn't in the index.

## Downloads

The pages under `/files/` are generated from `data/files.json`, an index of
the R2 bucket that holds the released files. It is committed so that the site
can be built without access to the bucket. To add files, upload them with
`rclone` (which keeps their original dates in the `mtime` metadata), then
update the index and commit it:

```sh
	% export CLOUDFLARE_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=...
	% npm run sync-files
```

This needs an R2 API token with "Object Read only" permission on that one
bucket. Deploys from `main` also sync first, without committing, if the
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

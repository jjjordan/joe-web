-- All-time downloads per file, not including SourceForge's.
CREATE TABLE IF NOT EXISTS totals (
  path TEXT NOT NULL PRIMARY KEY,
  n INTEGER NOT NULL
) WITHOUT ROWID;

-- Downloads per file per UTC day. `day` leads the key so that recent days can
-- be read without scanning the whole table.
CREATE TABLE IF NOT EXISTS daily (
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (day, path)
) WITHOUT ROWID;

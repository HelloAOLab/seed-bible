-- RSS and Atom feeds a library follows. See docs/custom-content-database.md §5.7.2.

CREATE TABLE feeds (
  id TEXT PRIMARY KEY,
  -- Who added it: the feed is checked with their sign-in.
  user_id TEXT NOT NULL,
  content_record_name TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  -- off | with_passage
  auto_publish TEXT NOT NULL DEFAULT 'off',
  category_id TEXT,
  -- active | paused_signin
  status TEXT NOT NULL,
  -- The adder's session key, encrypted. Replaced whenever their app hands
  -- over a newer one; NULL once CasualOS says it has ended.
  session_key_enc TEXT,
  -- From the feed's last answer, for conditional requests.
  etag TEXT,
  last_modified TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_checked_at INTEGER,
  next_check_at INTEGER NOT NULL,
  -- Checks failed in a row, which spaces the next ones out.
  failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_import_at INTEGER,
  last_added INTEGER,
  last_published INTEGER,
  last_failed INTEGER,
  -- JSON chapter keys an earlier auto-publish couldn't rebuild.
  pending_publish TEXT
);

CREATE UNIQUE INDEX feeds_by_library_url ON feeds (content_record_name, url);
CREATE INDEX feeds_due ON feeds (status, next_check_at);
CREATE INDEX feeds_by_user ON feeds (user_id);

-- The entries a feed has already handed over (or was told to skip), so each
-- is imported once. Kept after the import's own rows are deleted.
CREATE TABLE feed_entries (
  feed_id TEXT NOT NULL,
  -- The entry's link, normalized; its guid when it has no link.
  entry_key TEXT NOT NULL,
  -- The item it was imported as; NULL for one skipped.
  item_id TEXT,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (feed_id, entry_key)
);

-- A feed's imports run beside the owner's own, so they don't take the
-- library's one import slot; each feed has one at a time instead.
ALTER TABLE import_jobs ADD COLUMN feed_id TEXT;
DROP INDEX one_active_import;
CREATE UNIQUE INDEX one_active_import ON import_jobs (content_record_name)
  WHERE status IN ('listing', 'awaiting_pick', 'running', 'paused_signin')
    AND feed_id IS NULL;
CREATE UNIQUE INDEX one_active_feed_import ON import_jobs (feed_id)
  WHERE status IN ('running', 'paused_signin') AND feed_id IS NOT NULL;

-- JSON chapter keys of an item saved as published, rebuilt when the import ends.
ALTER TABLE import_items ADD COLUMN publish_keys TEXT;

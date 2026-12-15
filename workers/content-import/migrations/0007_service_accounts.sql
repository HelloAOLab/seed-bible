-- Each studio's own CasualOS account, which imports and feeds in the
-- studio's libraries run as. See docs/custom-content-database.md §5.8.

CREATE TABLE service_accounts (
  studio_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  -- Its latest session, encrypted. Sessions last about an hour; a new one
  -- is asked for, signed with the worker's service key, as this one ends.
  session_key_enc TEXT,
  session_expires_at INTEGER,
  session_issued_at INTEGER,
  -- When it was first seen in, or added to, the studio.
  joined_at INTEGER,
  -- When the worker found it taken out of the studio again (missing from
  -- the members, or refused access while working). The worker won't add it
  -- back by itself; a manager can, from the app's banner.
  removed_at INTEGER,
  created_at INTEGER NOT NULL
);

-- Set when an import or feed runs as its studio's service account, which
-- it then holds instead of a session key of its own (session_key_enc).
ALTER TABLE import_jobs ADD COLUMN studio_id TEXT;
ALTER TABLE feeds ADD COLUMN studio_id TEXT;

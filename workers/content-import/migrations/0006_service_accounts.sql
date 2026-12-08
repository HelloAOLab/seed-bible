-- Each studio's own CasualOS account, which imports and feeds in the
-- studio's libraries run as. See docs/custom-content-database.md §5.8.

CREATE TABLE service_accounts (
  studio_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  -- Its session key, encrypted. It doesn't expire.
  session_key_enc TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Set when an import or feed runs as its studio's service account rather
-- than with the session key of the person who started it.
ALTER TABLE import_jobs ADD COLUMN studio_id TEXT;
ALTER TABLE feeds ADD COLUMN studio_id TEXT;

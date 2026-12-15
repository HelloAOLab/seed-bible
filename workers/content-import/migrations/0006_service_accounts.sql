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
  -- When work running as the account was refused by CasualOS: the studio
  -- took it out, or its library left the studio. The worker won't add it
  -- back; an admin can, from the studio's members.
  removed_at INTEGER,
  created_at INTEGER NOT NULL
);

-- Set when an import or feed runs as its studio's service account, which
-- it then holds instead of a session key of its own (session_key_enc).
ALTER TABLE import_jobs ADD COLUMN studio_id TEXT;
ALTER TABLE feeds ADD COLUMN studio_id TEXT;

-- Showcase pages: the page a sample's maker sends the ministry it was made
-- for. Anyone with the token can see it, and can remove the sample from it.
-- One per sample.

CREATE TABLE showcases (
  token TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL UNIQUE,
  branding_id TEXT NOT NULL,
  prepared_for TEXT NOT NULL,
  note TEXT,
  contact_name TEXT,
  contact_email TEXT,
  -- The passage the page's reader frames open at, as JSON.
  passage TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

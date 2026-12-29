-- Sample brandings: brandings made for a ministry before they've asked for
-- one, which someone signing in with an address at the sample's domain can
-- claim. The studio's service account (service_accounts) is an admin of the
-- studio, so it can hand the branding over.

CREATE TABLE samples (
  studio_id TEXT PRIMARY KEY,
  branding_id TEXT NOT NULL,
  -- Only an address at this email domain can claim it.
  domain TEXT NOT NULL,
  -- Who made it; taken off the team when it's claimed.
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  -- Set while a claim is handing it over, and kept once it's done.
  claimed_by TEXT,
  claimed_at INTEGER
);

-- Claims waiting for the code the worker emailed. The worker sends the
-- sign-in code itself, so it knows the address is at the sample's domain.
CREATE TABLE sample_claims (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL,
  email TEXT NOT NULL,
  -- CasualOS's login request, which the code completes.
  user_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  -- Wrong codes so far; the claim ends after a few.
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX sample_claims_by_studio ON sample_claims (studio_id, created_at);

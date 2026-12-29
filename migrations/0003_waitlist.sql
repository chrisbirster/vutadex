-- A launch notification request grants no account, entitlement or closet access.
-- To honor a withdrawal, delete from waitlist by email, never from users.
CREATE TABLE waitlist (
  email TEXT PRIMARY KEY NOT NULL COLLATE NOCASE CHECK (length(email) BETWEEN 3 AND 254),
  plan TEXT NOT NULL CHECK (plan IN ('free', 'plus')),
  consented_at INTEGER NOT NULL DEFAULT (unixepoch()),
  consent_version TEXT NOT NULL DEFAULT 'launch-v1'
);

-- Separate abuse counters from the addresses and from sign-in throttling.
CREATE TABLE waitlist_limits (
  scope BLOB PRIMARY KEY NOT NULL,
  reset_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
CREATE INDEX waitlist_limit_expiry ON waitlist_limits(reset_at);

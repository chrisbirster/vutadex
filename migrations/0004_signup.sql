-- Unverified addresses live only on a short-lived link. A pending signup
-- never owns photos, a closet, a subscription or a session.
CREATE TABLE signup_links (
  token_hash TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE CHECK (length(email) BETWEEN 3 AND 254),
  expires_at INTEGER NOT NULL
);
CREATE INDEX signup_link_expiry ON signup_links(expires_at);
CREATE INDEX signup_link_recipient ON signup_links(email);
CREATE INDEX mail_limit_expiry ON mail_limits(reset_at);

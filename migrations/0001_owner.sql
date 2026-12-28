-- Owners are provisioned out of band. No public registration or first-login claim.
CREATE TABLE users (
 id TEXT PRIMARY KEY NOT NULL,
 email TEXT NOT NULL COLLATE NOCASE UNIQUE,
 created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE photos (
 id TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 object_key TEXT NOT NULL UNIQUE,
 mime TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/webp','image/png')),
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 CHECK (object_key = 'users/' || user_id || '/photos/' || id)
);
CREATE INDEX photos_by_user ON photos(user_id, id);
CREATE TABLE wardrobes (
 user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
 data TEXT NOT NULL CHECK(json_valid(data))
);
CREATE TABLE magic_links (
 token_hash TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL
);
CREATE INDEX link_expiry ON magic_links(expires_at);
CREATE TABLE sessions (
 token_hash TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL
);
CREATE INDEX session_expiry ON sessions(expires_at);
CREATE TABLE mail_limits (
 scope TEXT PRIMARY KEY NOT NULL,
 reset_at INTEGER NOT NULL,
 attempts INTEGER NOT NULL
);

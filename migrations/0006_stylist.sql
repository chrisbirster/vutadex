-- One bounded counter row per participating member. No prompts, outfits, or model answers.
CREATE TABLE stylist_usage (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  utc_month TEXT NOT NULL, monthly INTEGER NOT NULL,
  utc_day TEXT NOT NULL, daily INTEGER NOT NULL,
  minute INTEGER NOT NULL, recent INTEGER NOT NULL
);
CREATE INDEX stylist_usage_by_day ON stylist_usage(utc_day, daily);

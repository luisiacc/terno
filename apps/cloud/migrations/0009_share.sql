-- Plan 320 §3.3–3.4: the accounts that have a share object (written at the bootstrap; `pro_seen_at` refreshed at most
-- daily while the account uses it under Pro; the daily cron deletes an object 180 days past it unless Pro now), and a
-- session's step-up (a sign-in code verified for that session, good for 10 minutes). Adds only.

CREATE TABLE share_objects (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  created_at INTEGER NOT NULL,
  pro_seen_at INTEGER NOT NULL
);
CREATE INDEX share_objects_pro_seen ON share_objects(pro_seen_at);

ALTER TABLE sessions ADD COLUMN step_up_at INTEGER;

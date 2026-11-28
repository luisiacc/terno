-- Plan 301: the admin page. Shape only: two columns and three tables.

-- where a subscription row comes from: 'creem' (reconciled from Creem) or 'grant' (given by the admin); descriptive,
-- so no CHECK list (plan 267). Creem's reconciliation writes only 'creem' rows.
ALTER TABLE subscriptions ADD COLUMN source TEXT NOT NULL DEFAULT 'creem';
-- the admin's "End Pro now", kept apart from `revoked` (a refund or dispute) so neither can undo the other
ALTER TABLE subscriptions ADD COLUMN suspended_at INTEGER;

-- what the admin added to an account's AI guard for one billing period
CREATE TABLE ai_guard_lifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  period TEXT NOT NULL,
  micros INTEGER NOT NULL CHECK (micros > 0),
  created_at INTEGER NOT NULL
);
CREATE INDEX ai_guard_lifts_period ON ai_guard_lifts(account_id, period);

-- every admin action, with the reason given; detail is JSON the page shows
CREATE TABLE admin_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  action TEXT NOT NULL,
  account_id TEXT,
  subject TEXT,
  reason TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX admin_actions_account ON admin_actions(account_id, at);

-- one-time login codes already used (each works once, for a minute)
CREATE TABLE admin_logins (
  code_hash TEXT PRIMARY KEY,
  used_at INTEGER NOT NULL
);

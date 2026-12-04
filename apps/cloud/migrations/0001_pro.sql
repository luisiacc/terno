-- Plan 298: Terno's Pro server. Times are ms since the epoch; secrets and tokens are stored only as hashes.
-- Descriptive values (Creem's statuses, upstream names, event types) carry no CHECK list (plan 267); a state machine does.

CREATE TABLE installs (
  id TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- revision 3: a purchase made on an install, proven by its secret; redeemable 30 days once paid
CREATE TABLE claims (
  id TEXT PRIMARY KEY,
  install_id TEXT NOT NULL REFERENCES installs(id),
  secret_hash TEXT NOT NULL,
  checkout_id TEXT UNIQUE,
  checkout_url TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'redeemed', 'void')),
  subscription_id TEXT,
  customer_id TEXT,
  account_id TEXT REFERENCES accounts(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  checked_at INTEGER,
  paid_at INTEGER,
  redeemed_at INTEGER
);
CREATE INDEX claims_install ON claims(install_id, created_at);
CREATE INDEX claims_subscription ON claims(subscription_id);

-- Creem's state as last reconciled; eligible_until is the one eligibility rule's answer (eligibility.ts), 0 when none
CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  claim_id TEXT,
  account_id TEXT REFERENCES accounts(id),
  customer_id TEXT,
  status TEXT NOT NULL,
  period_start INTEGER,
  period_end INTEGER,
  creem_updated_at INTEGER NOT NULL,
  eligible_until INTEGER NOT NULL,
  -- a refund or dispute ended it (revision 2), whatever Creem's status says
  revoked TEXT,
  synced_at INTEGER NOT NULL
);
CREATE INDEX subscriptions_account ON subscriptions(account_id, eligible_until);

-- revision 4: 90 days, sliding, revocable; bound to the install that signed in
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  install_id TEXT NOT NULL REFERENCES installs(id),
  created_at INTEGER NOT NULL,
  used_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX sessions_account ON sessions(account_id);

-- revision 2: an event is marked in the same batch as the state it led to
CREATE TABLE webhook_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  received_at INTEGER NOT NULL
);

-- revision 4: a code bound to an install and an address, stored as an HMAC under a server secret
CREATE TABLE email_challenges (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  install_id TEXT NOT NULL REFERENCES installs(id),
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  used_at INTEGER
);
CREATE INDEX email_challenges_email ON email_challenges(email, created_at);
CREATE INDEX email_challenges_install ON email_challenges(install_id, created_at);

-- fixed-window counters (installs per network, checkouts per install)
CREATE TABLE throttles (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
CREATE INDEX throttles_window ON throttles(window_start);

-- revision 4: the relay's own credential, an hour, never the session
CREATE TABLE ai_credentials (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  session_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX ai_credentials_session ON ai_credentials(session_hash);
CREATE INDEX ai_credentials_expiry ON ai_credentials(expires_at);

-- revisions 10 and 11: the guard's ledger. A row per request id within a billing period; `attempt` counts its dispatches
-- so a settlement lands once. While in flight (reserved, dispatched) reserved_micros counts against the guard.
CREATE TABLE ai_ledger (
  account_id TEXT NOT NULL REFERENCES accounts(id),
  period TEXT NOT NULL,
  request_id TEXT NOT NULL,
  upstream TEXT NOT NULL,
  model TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  reserved_micros INTEGER NOT NULL CHECK (reserved_micros >= 0),
  settled_micros INTEGER NOT NULL DEFAULT 0 CHECK (settled_micros >= 0),
  state TEXT NOT NULL CHECK (state IN ('reserved', 'dispatched', 'settled', 'released')),
  created_at INTEGER NOT NULL,
  settled_at INTEGER,
  PRIMARY KEY (account_id, period, request_id)
);
CREATE INDEX ai_ledger_open ON ai_ledger(account_id, state, created_at);

-- the local environment's mail sink: what would have been mailed (sign-in codes), read by tests and `last-code`
CREATE TABLE dev_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

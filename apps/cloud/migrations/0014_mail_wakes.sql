-- Random routing handles, epoch-scoped mailbox HMACs and provider leases. No addresses or mail credentials.
CREATE TABLE mail_leases (
  route TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  epoch INTEGER NOT NULL,
  holds TEXT NOT NULL,
  kind TEXT NOT NULL,
  subscription TEXT,
  expires INTEGER NOT NULL,
  busy_until INTEGER NOT NULL,
  owner TEXT,
  renew INTEGER NOT NULL DEFAULT 0,
  UNIQUE (account_id, epoch, holds)
);
CREATE INDEX mail_leases_expiry ON mail_leases(expires);

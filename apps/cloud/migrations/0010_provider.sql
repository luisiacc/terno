-- Plan 320 (owner, 2026-12-08): Pro from the connected account itself. A nonce this install asked for, put in the
-- Google or Microsoft sign-in it opened and spent once by that sign-in's ID token; kept until it ends (15 minutes).
CREATE TABLE provider_nonces (
  nonce_hash TEXT PRIMARY KEY,
  install_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX provider_nonces_expires ON provider_nonces (expires_at);

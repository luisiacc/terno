-- Plan 344: Pro starts on the install that paid, with no code. Its account exists before any address is proven. Only
-- columns are added (Codex critique #1: rebuilding `accounts` under other tables' foreign keys can fail on D1):
--   started_by     the claim whose purchase made the account (NULL: a code made it, as before)
--   claimed_email  the owner's address as the app said it at the start: never trusted, kept for restoring and the admin
--   adopted_at     when a code proved the claimed address and the account took it
-- An unproven account (started_by set, adopted_at NULL) holds `<id>@unproven.invalid` in `email`: unique, never
-- deliverable (RFC 2606's .invalid), and no code is ever sent to it.
ALTER TABLE accounts ADD COLUMN started_by TEXT;
ALTER TABLE accounts ADD COLUMN claimed_email TEXT;
ALTER TABLE accounts ADD COLUMN adopted_at INTEGER;
-- Codex code review #5: the code use (email_challenges.used_by) that adopted it, so only that request ends its sessions
ALTER TABLE accounts ADD COLUMN adopted_by TEXT;

-- a code adopts the oldest unproven account that claimed its address
CREATE INDEX accounts_claimed ON accounts(claimed_email, created_at, id) WHERE started_by IS NOT NULL AND adopted_at IS NULL;

-- Codex critique #6: a code's use is marked by the one request that used it, so only that request's batch adopts,
-- revokes and opens a session (two at the same millisecond can't both pass)
ALTER TABLE email_challenges ADD COLUMN used_by TEXT;

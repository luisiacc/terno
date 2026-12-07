-- Plan 349 (Codex code review #1): the payment Creem's last transaction was when a refund or dispute ended Pro, so the
-- admin's Restore asks for a payment made after it, never the one disputed. Shape only; NULL on rows revoked before it
-- (Restore refuses those: the admin gives Pro until a date instead).
ALTER TABLE subscriptions ADD COLUMN revoked_tx TEXT;

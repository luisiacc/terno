-- Plan 372: Pro bought through Apple's in-app purchase. Shape only: two columns, an index and a table.
--   apple_original_tx  the App Store subscription a row keeps (its originalTransactionId), NULL for Creem and grants;
--                      one row per App Store subscription (the partial unique index), so one subscription is one account's
--   store_env          where Apple sold it: 'production', or 'sandbox' (TestFlight and App Review, on production only
--                      while APPLE_ALLOW_SANDBOX is set); descriptive, so no CHECK list (plan 267): the Worker writes it
-- An Apple row's `source` is 'apple' (no CHECK on source either), its `creem_updated_at` holds the signedDate of the
-- newest App Store word applied (updates move forward only), and `revoked_tx` the transaction a refund took back.
ALTER TABLE subscriptions ADD COLUMN apple_original_tx TEXT;
ALTER TABLE subscriptions ADD COLUMN store_env TEXT;
CREATE UNIQUE INDEX subscriptions_apple ON subscriptions(apple_original_tx) WHERE apple_original_tx IS NOT NULL;

-- the appAccountToken a purchase was made with, and the claim it pays (StoreKit carries the token into Apple's signed
-- transaction, so a purchase finds its claim, from the phone or from Apple's notification, whichever comes first)
CREATE TABLE apple_claims (
  app_account_token TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL UNIQUE,
  product_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

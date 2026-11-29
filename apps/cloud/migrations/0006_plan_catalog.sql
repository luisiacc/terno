-- Plan 308: Pro's plans on the server, so a tier (Pro+), its prices, its monthly AI limit and its upgrade prompt can be
-- changed from the admin with no app update. Shape only: with no rows, the code's default Pro stands in (today's env
-- products, $15 and $144, the $50 limit), so nothing changes until the admin adds a tier.

-- A tier: its rank (higher is more), whether it's offered now, its monthly AI limit and the amount at which the app is
-- told to suggest a higher tier, and its words in each language (JSON the Worker validates: plan 267).
CREATE TABLE plan_tiers (
  id TEXT PRIMARY KEY,
  rank INTEGER NOT NULL,
  offered INTEGER NOT NULL DEFAULT 0 CHECK (offered IN (0, 1)),
  guard_micros INTEGER NOT NULL CHECK (guard_micros > 0),
  prompt_micros INTEGER CHECK (prompt_micros IS NULL OR prompt_micros > 0),
  copy TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);

-- Every Creem product ever sold, mapped to its tier and interval, kept when retired (its subscribers, resyncs and
-- pending purchases still need it). The tier's offered product for an interval is its one not retired.
CREATE TABLE plan_products (
  product_id TEXT PRIMARY KEY,
  tier_id TEXT NOT NULL,
  interval TEXT NOT NULL,
  cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  retired_at INTEGER
);
CREATE INDEX plan_products_tier ON plan_products(tier_id, interval, retired_at);

-- The catalog's revision: one more with every edit, in the edit's own batch, so what an app was shown is told apart from
-- any later edit whatever order they commit in (the Codex code review #4: never a timestamp). No row: revision 0.
CREATE TABLE plan_revision (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL
);
-- at most one product on sale per tier and interval
CREATE UNIQUE INDEX plan_products_selling ON plan_products(tier_id, interval) WHERE retired_at IS NULL;

-- A purchase remembers the exact product it sells (a reused checkout must be for the same one, and so must its payment)
-- and its tier; a subscription its tier (its limit, its upgrade). Rows from before: Pro.
ALTER TABLE claims ADD COLUMN tier TEXT;
ALTER TABLE claims ADD COLUMN product TEXT;
ALTER TABLE subscriptions ADD COLUMN tier TEXT;

-- One change of plan at a time per subscription: the open row is the lock, and what a lost answer is reconciled from.
CREATE TABLE tier_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  from_product TEXT NOT NULL,
  to_product TEXT NOT NULL,
  state TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX tier_changes_open ON tier_changes(subscription_id) WHERE state = 'started';
CREATE INDEX tier_changes_account ON tier_changes(account_id, created_at);

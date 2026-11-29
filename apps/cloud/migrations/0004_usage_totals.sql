-- Plan 305: what Terno AI costs, kept as totals that last. The ledger becomes the guard's working table only (its
-- finished rows go after a day); each request's numbers are added to the totals as it settles and are never recomputed
-- from the ledger. Shape, plus one small backfill of the totals from the rows there now.

-- one request's metrics, carried into the totals by the triggers below; they go with the row
ALTER TABLE ai_ledger ADD COLUMN feature TEXT;
ALTER TABLE ai_ledger ADD COLUMN outcome TEXT;
-- observed only: null when the provider didn't say (a billing estimate is never recorded as tokens)
ALTER TABLE ai_ledger ADD COLUMN input_tokens INTEGER;
ALTER TABLE ai_ledger ADD COLUMN output_tokens INTEGER;
ALTER TABLE ai_ledger ADD COLUMN cache_read_tokens INTEGER;
ALTER TABLE ai_ledger ADD COLUMN cache_write_tokens INTEGER;
-- from dispatch to the provider's response headers; null when it never answered
ALTER TABLE ai_ledger ADD COLUMN first_byte_ms INTEGER;

-- The three totals. `requests` = provider calls; `refused` = the guard's refusals (never a call); `metered` = calls with
-- observed usage (the token sums' denominator); `timed` = calls that got a response (duration's and first byte's).
-- Descriptive columns (feature, outcome) carry no CHECK list (plan 267): the relay checks what it writes.
CREATE TABLE ai_usage (
  account_id TEXT NOT NULL,
  month TEXT NOT NULL,
  feature TEXT NOT NULL,
  upstream TEXT NOT NULL,
  model TEXT NOT NULL,
  outcome TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  refused INTEGER NOT NULL DEFAULT 0,
  metered INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  first_byte_ms INTEGER NOT NULL DEFAULT 0,
  timed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, month, feature, upstream, model, outcome)
) WITHOUT ROWID;

CREATE TABLE ai_usage_users (
  account_id TEXT NOT NULL,
  month TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  refused INTEGER NOT NULL DEFAULT 0,
  metered INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  first_byte_ms INTEGER NOT NULL DEFAULT 0,
  timed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, month)
) WITHOUT ROWID;
-- a month's users, costliest first, without reading other months
CREATE INDEX ai_usage_users_month ON ai_usage_users(month, cost_micros);

-- how many users had AI each month, counted when a user's month first appears (an upsert that updates fires no INSERT
-- trigger), so the trend reads twelve rows, not every user's (Codex review #9)
CREATE TABLE ai_usage_months (
  month TEXT PRIMARY KEY,
  users INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE TRIGGER ai_usage_months_user AFTER INSERT ON ai_usage_users BEGIN INSERT INTO ai_usage_months (month, users) VALUES (NEW.month, 1) ON CONFLICT DO UPDATE SET users = users + 1; END;

CREATE TABLE ai_usage_totals (
  month TEXT NOT NULL,
  feature TEXT NOT NULL,
  upstream TEXT NOT NULL,
  model TEXT NOT NULL,
  outcome TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  refused INTEGER NOT NULL DEFAULT 0,
  metered INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  first_byte_ms INTEGER NOT NULL DEFAULT 0,
  timed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (month, feature, upstream, model, outcome)
) WITHOUT ROWID;

-- The one way into the totals: inserting a row here adds its numbers to all three. The ledger's triggers, the relay's
-- refusal count and the mock data all come through it, so the rule for adding up lives in one place.
CREATE VIEW ai_usage_add AS SELECT account_id, month, feature, upstream, model, outcome, requests, refused, metered, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_micros, duration_ms, first_byte_ms, timed FROM ai_usage WHERE 0;
CREATE TRIGGER ai_usage_add_insert INSTEAD OF INSERT ON ai_usage_add BEGIN INSERT INTO ai_usage VALUES (NEW.account_id, NEW.month, NEW.feature, NEW.upstream, NEW.model, NEW.outcome, NEW.requests, NEW.refused, NEW.metered, NEW.input_tokens, NEW.output_tokens, NEW.cache_read_tokens, NEW.cache_write_tokens, NEW.cost_micros, NEW.duration_ms, NEW.first_byte_ms, NEW.timed) ON CONFLICT DO UPDATE SET requests = requests + excluded.requests, refused = refused + excluded.refused, metered = metered + excluded.metered, input_tokens = input_tokens + excluded.input_tokens, output_tokens = output_tokens + excluded.output_tokens, cache_read_tokens = cache_read_tokens + excluded.cache_read_tokens, cache_write_tokens = cache_write_tokens + excluded.cache_write_tokens, cost_micros = cost_micros + excluded.cost_micros, duration_ms = duration_ms + excluded.duration_ms, first_byte_ms = first_byte_ms + excluded.first_byte_ms, timed = timed + excluded.timed; INSERT INTO ai_usage_users VALUES (NEW.account_id, NEW.month, NEW.requests, NEW.refused, NEW.metered, NEW.input_tokens, NEW.output_tokens, NEW.cache_read_tokens, NEW.cache_write_tokens, NEW.cost_micros, NEW.duration_ms, NEW.first_byte_ms, NEW.timed) ON CONFLICT DO UPDATE SET requests = requests + excluded.requests, refused = refused + excluded.refused, metered = metered + excluded.metered, input_tokens = input_tokens + excluded.input_tokens, output_tokens = output_tokens + excluded.output_tokens, cache_read_tokens = cache_read_tokens + excluded.cache_read_tokens, cache_write_tokens = cache_write_tokens + excluded.cache_write_tokens, cost_micros = cost_micros + excluded.cost_micros, duration_ms = duration_ms + excluded.duration_ms, first_byte_ms = first_byte_ms + excluded.first_byte_ms, timed = timed + excluded.timed; INSERT INTO ai_usage_totals VALUES (NEW.month, NEW.feature, NEW.upstream, NEW.model, NEW.outcome, NEW.requests, NEW.refused, NEW.metered, NEW.input_tokens, NEW.output_tokens, NEW.cache_read_tokens, NEW.cache_write_tokens, NEW.cost_micros, NEW.duration_ms, NEW.first_byte_ms, NEW.timed) ON CONFLICT DO UPDATE SET requests = requests + excluded.requests, refused = refused + excluded.refused, metered = metered + excluded.metered, input_tokens = input_tokens + excluded.input_tokens, output_tokens = output_tokens + excluded.output_tokens, cache_read_tokens = cache_read_tokens + excluded.cache_read_tokens, cache_write_tokens = cache_write_tokens + excluded.cache_write_tokens, cost_micros = cost_micros + excluded.cost_micros, duration_ms = duration_ms + excluded.duration_ms, first_byte_ms = first_byte_ms + excluded.first_byte_ms, timed = timed + excluded.timed; END;

-- A request settling (from in flight, by the relay or the sweep) adds itself once: its cost as what this settlement
-- added, its tokens as observed, its duration and first byte when the provider answered. The month is the UTC month it
-- settled in.
CREATE TRIGGER ai_usage_settle AFTER UPDATE OF state ON ai_ledger WHEN NEW.state = 'settled' AND OLD.state IN ('reserved', 'dispatched') BEGIN INSERT INTO ai_usage_add VALUES (NEW.account_id, strftime('%Y-%m', COALESCE(NEW.settled_at, NEW.created_at) / 1000, 'unixepoch'), COALESCE(NEW.feature, 'other'), NEW.upstream, NEW.model, COALESCE(NEW.outcome, 'unknown'), 1, 0, NEW.input_tokens IS NOT NULL, COALESCE(NEW.input_tokens, 0), COALESCE(NEW.output_tokens, 0), COALESCE(NEW.cache_read_tokens, 0), COALESCE(NEW.cache_write_tokens, 0), NEW.settled_micros - OLD.settled_micros, CASE WHEN NEW.first_byte_ms IS NULL THEN 0 ELSE MAX(0, COALESCE(NEW.settled_at, NEW.created_at) - NEW.created_at) END, COALESCE(NEW.first_byte_ms, 0), NEW.first_byte_ms IS NOT NULL); END;
-- a row written already settled (mock data, tests) counts too
CREATE TRIGGER ai_usage_inserted AFTER INSERT ON ai_ledger WHEN NEW.state = 'settled' BEGIN INSERT INTO ai_usage_add VALUES (NEW.account_id, strftime('%Y-%m', COALESCE(NEW.settled_at, NEW.created_at) / 1000, 'unixepoch'), COALESCE(NEW.feature, 'other'), NEW.upstream, NEW.model, COALESCE(NEW.outcome, 'unknown'), 1, 0, NEW.input_tokens IS NOT NULL, COALESCE(NEW.input_tokens, 0), COALESCE(NEW.output_tokens, 0), COALESCE(NEW.cache_read_tokens, 0), COALESCE(NEW.cache_write_tokens, 0), NEW.settled_micros, CASE WHEN NEW.first_byte_ms IS NULL THEN 0 ELSE MAX(0, COALESCE(NEW.settled_at, NEW.created_at) - NEW.created_at) END, COALESCE(NEW.first_byte_ms, 0), NEW.first_byte_ms IS NOT NULL); END;

-- The guard's counter keeps what was spent when a finished row goes (it goes after a day now): a deleted row gives back
-- only what it still held in flight. Migration 0003's trigger subtracted settled spend too, which would have handed a
-- user's spend back mid-period.
DROP TRIGGER ai_spend_delete;
-- the admin's accounts near the guard, by the spend's level, without reading every period (Codex review #9)
CREATE INDEX ai_spend_level ON ai_spend(settled_micros + in_flight_micros);
CREATE TRIGGER ai_spend_delete AFTER DELETE ON ai_ledger WHEN OLD.state IN ('reserved', 'dispatched') BEGIN UPDATE ai_spend SET in_flight_micros = in_flight_micros - OLD.reserved_micros WHERE account_id = OLD.account_id AND period = OLD.period; END;

-- what's settled now, into the totals (no users yet: staging's few rows); feature and outcome weren't known then
INSERT INTO ai_usage_add SELECT account_id, strftime('%Y-%m', COALESCE(settled_at, created_at) / 1000, 'unixepoch'), 'other', upstream, model, 'unknown', COUNT(*), 0, 0, 0, 0, 0, 0, SUM(settled_micros), 0, 0, 0 FROM ai_ledger WHERE state = 'settled' GROUP BY 1, 2, 4, 5;
-- then the finished rows go (Codex review #2): they held SDK retry keys as sent, which the ledger now stores only hashed.
-- Their cost stays in the totals (just above) and in ai_spend (the delete trigger above keeps settled spend). Rows in
-- flight stay until they settle.
DELETE FROM ai_ledger WHERE state IN ('settled', 'released');

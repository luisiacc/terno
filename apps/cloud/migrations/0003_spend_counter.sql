-- 2026-11-28 review: cheap at scale. Shape, plus one backfill of the new counter from the ledger it summarizes.

-- #12: expiry deletes by time use an index, not a scan of every user's rows
CREATE INDEX email_challenges_created ON email_challenges(created_at);
CREATE INDEX dev_outbox_created ON dev_outbox(created_at);
-- Fable #11: the portal's and the admin's lookups by Creem customer
CREATE INDEX subscriptions_customer ON subscriptions(customer_id);
CREATE INDEX claims_customer ON claims(customer_id);

-- #11: per account and billing period, what's settled and what's in flight, so a reservation reads one row instead of
-- summing the period's requests. Kept by triggers on ai_ledger, so every path that writes the ledger keeps it right.
CREATE TABLE ai_spend (
  account_id TEXT NOT NULL,
  period TEXT NOT NULL,
  settled_micros INTEGER NOT NULL DEFAULT 0,
  in_flight_micros INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, period)
);
INSERT INTO ai_spend (account_id, period, settled_micros, in_flight_micros) SELECT account_id, period, SUM(settled_micros), SUM(CASE WHEN state IN ('reserved', 'dispatched') THEN reserved_micros ELSE 0 END) FROM ai_ledger GROUP BY account_id, period;
CREATE TRIGGER ai_spend_insert AFTER INSERT ON ai_ledger BEGIN INSERT INTO ai_spend (account_id, period, settled_micros, in_flight_micros) VALUES (NEW.account_id, NEW.period, NEW.settled_micros, CASE WHEN NEW.state IN ('reserved', 'dispatched') THEN NEW.reserved_micros ELSE 0 END) ON CONFLICT(account_id, period) DO UPDATE SET settled_micros = settled_micros + excluded.settled_micros, in_flight_micros = in_flight_micros + excluded.in_flight_micros; END;
CREATE TRIGGER ai_spend_update AFTER UPDATE ON ai_ledger BEGIN UPDATE ai_spend SET settled_micros = settled_micros - OLD.settled_micros + NEW.settled_micros, in_flight_micros = in_flight_micros - (CASE WHEN OLD.state IN ('reserved', 'dispatched') THEN OLD.reserved_micros ELSE 0 END) + (CASE WHEN NEW.state IN ('reserved', 'dispatched') THEN NEW.reserved_micros ELSE 0 END) WHERE account_id = NEW.account_id AND period = NEW.period; END;
CREATE TRIGGER ai_spend_delete AFTER DELETE ON ai_ledger BEGIN UPDATE ai_spend SET settled_micros = settled_micros - OLD.settled_micros, in_flight_micros = in_flight_micros - (CASE WHEN OLD.state IN ('reserved', 'dispatched') THEN OLD.reserved_micros ELSE 0 END) WHERE account_id = OLD.account_id AND period = OLD.period; END;

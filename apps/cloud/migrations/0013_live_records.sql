-- Plan 487. At most one outstanding, single-use upgrade per session.
ALTER TABLE sessions ADD COLUMN live_hash TEXT;
ALTER TABLE sessions ADD COLUMN live_until INTEGER;
CREATE UNIQUE INDEX sessions_live ON sessions(live_hash) WHERE live_hash IS NOT NULL;

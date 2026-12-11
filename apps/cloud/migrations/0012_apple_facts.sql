-- Plan 372, Astra's review: shape only, one column.
--   apple_facts  what an App Store row knows beyond its other columns, as JSON the Worker writes and checks (plan 267):
--                Apple's billing grace deadline (`grace`), the newest phone transaction's signedDate (`txAt`; the
--                notifications' own clock stays creem_updated_at) and the latest refund decision with its signedDate
--                (`refund`). NULL on other rows, and on an App Store row until its next word (read as none).
ALTER TABLE subscriptions ADD COLUMN apple_facts TEXT;

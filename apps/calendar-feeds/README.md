# Local calendar feeds

This opt-in test service publishes read-only iCalendar snapshots on loopback. It runs independently of Terno and has no access to mail, contacts, private sync or calendar updates. Use Node 24, synthetic files and a private directory. Terno requires HTTPS for external subscriptions. The loopback HTTP endpoint is for local tests only.

1. In Calendar, choose **Export calendar → Busy times only (90 days)…** for `availability.terno.json`, or **Public titles and times (90 days)…** for `schedule.terno.json` on a writable Terno calendar. The latter includes only events explicitly marked Public. Review the titles before publishing. Both exports omit notes, guests, conference fields and locations.
2. From this directory, run `node console.mjs /private/path/test.db publish schedule.terno.json 2027-01-31T00:00:00Z receipt.json`. Choose a future expiry within 90 days. Keep the receipt private. Anyone with its path can read the feed.
3. Run `node console.mjs /private/path/test.db serve 8789` and append the receipt path to `http://127.0.0.1:8789`. The feed contains the last file you published.
4. To update the same URL, run publish again with a fresh output filename and the latest receipt as the final argument. To withdraw a feed, use `node console.mjs /private/path/test.db revoke FEED_ID`. Expired feeds are unavailable immediately. Run `node console.mjs /private/path/test.db purge` for physical cleanup of expired feeds.

Existing feed databases and URLs are compatible. The service leaves old reservation records untouched. Use a new database for new test data and dispose of old test files when no longer needed.

Run `node --test publications.test.mjs` for local checks.

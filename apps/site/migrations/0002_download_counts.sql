-- plan 363: downloads, counted per UTC day and file: one tally of browsers and bots, and for browsers, separate tallies by country, by where the click came from and by system. Never their combination, and nothing that tells one person from another. Values are closed sets the Worker checks (plan 267: no CHECK lists).
CREATE TABLE IF NOT EXISTS download_counts (
  day TEXT NOT NULL,
  file TEXT NOT NULL,
  dimension TEXT NOT NULL,
  value TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, file, dimension, value)
);

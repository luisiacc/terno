/**
 * Plan 320 §3.2: the account's share object's tables, in code and versioned in `meta.schema`, run once per wake inside
 * `blockConcurrencyWhile`. Rowid tables for anything holding ciphertext (an answer is up to 128 KB; `WITHOUT ROWID`
 * suits small rows only). `kind` is a descriptive value the object checks in code (plan 267); `calls.state` is a
 * behaviour flag and keeps its CHECK.
 */
const STEPS: readonly string[][] = [
  // 1: the call cache and the substrate
  [
    `CREATE TABLE calls (key BLOB PRIMARY KEY, state INTEGER NOT NULL CHECK (state IN (0, 1)), lease TEXT, holder TEXT,
      attempt TEXT, until INTEGER, at INTEGER NOT NULL, epoch INTEGER NOT NULL, ct BLOB)`,
    "CREATE INDEX calls_stored_at ON calls(at) WHERE state = 1",
    "CREATE INDEX calls_held_until ON calls(until) WHERE state = 0",
    "CREATE TABLE devices (install_id TEXT PRIMARY KEY, epoch INTEGER NOT NULL, added_at INTEGER NOT NULL, seen_at INTEGER) WITHOUT ROWID",
    `CREATE TABLE homes (token BLOB PRIMARY KEY, install_id TEXT, released INTEGER NOT NULL DEFAULT 0, home_seen_at INTEGER,
      sent_through INTEGER) WITHOUT ROWID`,
    "CREATE TABLE pairings (id TEXT PRIMARY KEY, json TEXT NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID",
    `CREATE TABLE records (id BLOB PRIMARY KEY, kind TEXT NOT NULL, holds BLOB NOT NULL, hlc TEXT NOT NULL, seq INTEGER NOT NULL,
      expires INTEGER, thread INTEGER NOT NULL DEFAULT 0, ct BLOB NOT NULL)`,
    "CREATE INDEX records_holds_seq ON records(holds, seq)",
    "CREATE INDEX records_thread_seq ON records(thread, seq) WHERE thread > 0",
    "CREATE INDEX records_expires ON records(expires) WHERE expires IS NOT NULL",
  ],
  // 2: a home's send deadline and the home it replaced (JSON the object checks), kept with the assignment, so a retried
  // take, a confirmation and a pull all answer the deadline the first take set (plan 320's substrate review, A4)
  ["ALTER TABLE homes ADD COLUMN active_after INTEGER NOT NULL DEFAULT 0", "ALTER TABLE homes ADD COLUMN previous TEXT"],
  // 3: each home's revision (the object's `homes_rev`, rising with every change to any home), so a device orders what it
  // hears (plan 321's final review, G1: a pull begun before a move never undoes it)
  ["ALTER TABLE homes ADD COLUMN rev INTEGER NOT NULL DEFAULT 0"],
  // 4: §4.7's joins (JSON the object checks: ek, the pointer, proof, the claim, the answer; ~4.5 KB, so a rowid table)
  ["CREATE TABLE joins (id TEXT PRIMARY KEY, install_id TEXT NOT NULL, json TEXT NOT NULL, until INTEGER NOT NULL)", "CREATE INDEX joins_install ON joins(install_id)"],
  // 5: §4.7 item 7's added events (the code review, A1): each install the root was handed to, by `devices_rev`, kept
  // when it leaves again (the newest ADDED_EVENTS_MAX)
  ["CREATE TABLE added (rev INTEGER PRIMARY KEY, install_id TEXT NOT NULL, at INTEGER NOT NULL)"],
  // 6: plan 371's shared scheduled sends, by a random id: the revision and time, the state (a behaviour, so its CHECK
  // stays: 0 scheduled, 1 claimed, 2 sent, 3 given back, 4 cancelled), who claimed it with which attempt, the outcome
  // sealed under the epoch's key, and when the row may go. Kept across epochs (a send claimed in one is never claimed
  // again in the next); a rowid-less table of small rows
  [
    `CREATE TABLE sends (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, send_at INTEGER NOT NULL,
      state INTEGER NOT NULL CHECK (state IN (0, 1, 2, 3, 4)), holder TEXT, attempt TEXT, claimed_at INTEGER, sealed BLOB,
      sweep_at INTEGER NOT NULL) WITHOUT ROWID`,
    "CREATE INDEX sends_sweep ON sends(sweep_at)",
  ],
  // 7: plan 371, Astra's review 4: state 5, taken back by its scheduling device to send alone (`holder`); the state's CHECK
  // guards behaviour, so the table is made again with it (a few small rows)
  [
    `CREATE TABLE sends_next (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, send_at INTEGER NOT NULL,
      state INTEGER NOT NULL CHECK (state IN (0, 1, 2, 3, 4, 5)), holder TEXT, attempt TEXT, claimed_at INTEGER, sealed BLOB,
      sweep_at INTEGER NOT NULL) WITHOUT ROWID`,
    "INSERT INTO sends_next SELECT id, revision, send_at, state, holder, attempt, claimed_at, sealed, sweep_at FROM sends",
    "DROP TABLE sends",
    "ALTER TABLE sends_next RENAME TO sends",
    "CREATE INDEX sends_sweep ON sends(sweep_at)",
  ],
  // 8: one expiring, session-bound silent notification destination per paired iPhone
  [`CREATE TABLE phones (install TEXT PRIMARY KEY, session TEXT NOT NULL, epoch INTEGER NOT NULL,
    token TEXT NOT NULL UNIQUE, sandbox INTEGER NOT NULL, expires INTEGER NOT NULL, next INTEGER NOT NULL DEFAULT 0,
    due INTEGER, attempts INTEGER NOT NULL DEFAULT 0, delivered INTEGER NOT NULL DEFAULT 0, generation TEXT NOT NULL) WITHOUT ROWID`],
  [
    "ALTER TABLE phones ADD COLUMN mail TEXT NOT NULL DEFAULT '[]'",
    "ALTER TABLE phones ADD COLUMN hint TEXT",
    "ALTER TABLE phones ADD COLUMN mail_due INTEGER NOT NULL DEFAULT 0",
    "CREATE TABLE mail_events (id TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID",
    "CREATE INDEX mail_events_at ON mail_events(at)",
  ],
  // 10: plan 540 stage 3: the mailboxes a phone wants alerts for (JSON), and the notices said in the last day by their
  // opaque ids, never a word of them; `sent`: the phone's own (0), a push on its way (1) or shown (2), which count against the phone's hour.
  // `sync_due`: other devices' decisions wait for a wake (1), whatever mail does, or are what one on its way brings (2)
  [
    "ALTER TABLE phones ADD COLUMN sync_due INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE phones ADD COLUMN alerts TEXT NOT NULL DEFAULT '[]'",
    "CREATE TABLE notices (id TEXT PRIMARY KEY, install TEXT NOT NULL, at INTEGER NOT NULL, sent INTEGER NOT NULL) WITHOUT ROWID",
    "CREATE INDEX notices_install ON notices(install, at)",
    "CREATE INDEX notices_at ON notices(at)",
  ],
];
export const SCHEMA_VERSION = STEPS.length;

/** Brings the object's storage to the current schema: each step and its version in one transaction. */
export function migrate(storage: DurableObjectStorage): void {
  const sql = storage.sql;
  sql.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");
  const at = Number(sql.exec<{ v: string }>("SELECT v FROM meta WHERE k = 'schema'").toArray()[0]?.v ?? 0);
  for (let v = at; v < STEPS.length; v++) {
    storage.transactionSync(() => {
      for (const statement of STEPS[v]!) sql.exec(statement);
      sql.exec("INSERT INTO meta (k, v) VALUES ('schema', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", String(v + 1));
    });
  }
}

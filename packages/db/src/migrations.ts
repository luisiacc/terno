import type { Db } from "./sqlite";
import { MigrationError, SchemaNewerError } from "./open-errors";

export interface Migration {
  version: number;
  name: string;
  sql: string;
  /**
   * Plan 255: why this step deletes or rewrites rows it finds. There is no backup before a migration, so a step that
   * does says so, and is rare: leaving an old column or table in place and cleaning up later is preferred.
   */
  rewrites?: string;
  /**
   * Plan 259: the step rebuilds a table other tables reference (SQLite's documented 12-step procedure), so foreign keys
   * are off while it runs: dropping the old table would otherwise run every ON DELETE CASCADE beneath it. The tables it
   * rebuilds are named; their references are checked (PRAGMA foreign_key_check) before the step commits, and the keys are
   * on again after it, whatever happened.
   */
  rebuildsReferenced?: readonly string[];
}

/** Plan 255: steps from here on follow the rule above (the ones before were written while a backup came first). */
export const REWRITE_RULE_FROM = 78;

/**
 * The statements of a step that delete or rewrite rows it finds: DROP TABLE, a dropped column, DELETE, UPDATE (any
 * form: an alias, INDEXED BY, an upsert's DO UPDATE; a foreign key's ON UPDATE is a clause, not a statement), and an INSERT that may replace a row (OR REPLACE, REPLACE INTO), a WITH before any of
 * them too. An INSERT that only adds rows, even copied from a SELECT, destroys nothing. Strings, quoted names and
 * comments are read in one pass (a `--` inside a string isn't a comment), then trigger bodies (which run later, on
 * the app's own writes) are left out.
 */
export function rowRewrites(sql: string): string[] {
  const code = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g, (t) => (t.startsWith("--") || t.startsWith("/*") ? " " : t.startsWith("'") ? " '' " : " _q "));
  // a trigger's body runs from its BEGIN (a WHEN clause before it may hold a CASE … END of its own) to the END that
  // closes it: the first END at a statement's start outside any CASE (a column may be named begin or end)
  let outside = "";
  const trigger = /\bCREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TRIGGER\b/gi;
  let at = 0;
  for (let m = trigger.exec(code); m; m = trigger.exec(code)) {
    outside += code.slice(at, m.index);
    const begin = /\bBEGIN\b/gi;
    begin.lastIndex = m.index;
    const b = begin.exec(code);
    const words = /\b(CASE|END)\b/gi;
    words.lastIndex = b ? b.index + b[0].length : code.length;
    let cases = 0;
    let end = code.length;
    for (let w = words.exec(code); w; w = words.exec(code)) {
      if (w[1]!.toUpperCase() === "CASE") cases++;
      else if (cases > 0) cases--;
      else if (/;\s*$/.test(code.slice(0, w.index))) {
        end = w.index + w[0].length;
        break;
      }
    }
    at = end;
    trigger.lastIndex = end;
  }
  outside += code.slice(at);
  const found: string[] = [];
  for (const raw of outside.split(";")) {
    const st = raw.trim().replace(/\s+/g, " ");
    if (!st) continue;
    if (/^DROP TABLE\b/i.test(st) || /^ALTER TABLE \S+ DROP\b/i.test(st) || /\bDELETE FROM\b/i.test(st) || /(?<!\bON )\bUPDATE\b/i.test(st) || /\bOR REPLACE\b|\bREPLACE INTO\b/i.test(st)) found.push(st);
  }
  return found;
}

/**
 * Thread location flags are aggregates over the thread's messages:
 *   in_inbox = any message in inbox (not trash/spam)
 *   in_trash = every message in trash
 *   in_spam  = every non-trash message is spam
 * Views derive from them (see queries.ts VIEW_WHERE). Each hot view has its own
 * partial index ordered (last_date DESC, id DESC) so list pages are index walks.
 */
/**
 * Plan 68: an account's own folders as its provider lists them, and which threads are in them (see folders.ts).
 * Pages walk (account, folder, date); selection scopes (account, folder, thread); counts the unread memberships.
 * Gmail memberships come from the labels already stored, so a mailbox from before has them at once.
 */
const FOLDERS_V24 = /* sql */ `
CREATE TABLE folders (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  path_json TEXT NOT NULL,
  selectable INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL,
  PRIMARY KEY (account_id, key)
) WITHOUT ROWID;
CREATE TABLE thread_folders (
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL,
  folder TEXT NOT NULL,
  last_date INTEGER NOT NULL,
  unread INTEGER NOT NULL,
  PRIMARY KEY (thread_id, folder)
) WITHOUT ROWID;
CREATE INDEX thread_folders_date ON thread_folders(account_id, folder, last_date DESC, thread_id DESC);
CREATE INDEX thread_folders_id ON thread_folders(account_id, folder, thread_id);
CREATE INDEX thread_folders_unread ON thread_folders(account_id, folder) WHERE unread = 1;
-- a folder's unread threads by date: its "Unread" filter walks only them (Codex R11: an all-read folder walked whole)
CREATE INDEX thread_folders_unread_date ON thread_folders(account_id, folder, last_date DESC, thread_id DESC) WHERE unread = 1;
-- each folder's unread threads, kept by the memberships' own writes (Codex R4: counting them on every counts
-- refresh was ~115 ms with 50k unread threads in 20 labels); a cascade from a thread or an account counts too
-- (a tally at zero goes: rows are only for folders with unread mail, so churn and removed accounts leave none: Codex R22)
CREATE TABLE folder_unread (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  folder TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (account_id, folder)
) WITHOUT ROWID;
-- a newly listed IMAP folder's memberships, rebuilt a slice at a time (its old rows, then its locations by UID), resumable
CREATE TABLE folder_rebuilds (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  phase INTEGER NOT NULL DEFAULT 0,
  after_uidvalidity INTEGER NOT NULL DEFAULT 0,
  after_uid INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, key)
) WITHOUT ROWID;
CREATE TRIGGER thread_folders_unread_ai AFTER INSERT ON thread_folders WHEN NEW.unread = 1 BEGIN
  INSERT INTO folder_unread (account_id, folder, n) VALUES (NEW.account_id, NEW.folder, 1) ON CONFLICT (account_id, folder) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER thread_folders_unread_ad AFTER DELETE ON thread_folders WHEN OLD.unread = 1 BEGIN
  UPDATE folder_unread SET n = n - 1 WHERE account_id = OLD.account_id AND folder = OLD.folder;
  DELETE FROM folder_unread WHERE account_id = OLD.account_id AND folder = OLD.folder AND n <= 0;
END;
CREATE TRIGGER thread_folders_unread_up AFTER UPDATE OF unread ON thread_folders WHEN OLD.unread = 0 AND NEW.unread = 1 BEGIN
  INSERT INTO folder_unread (account_id, folder, n) VALUES (NEW.account_id, NEW.folder, 1) ON CONFLICT (account_id, folder) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER thread_folders_unread_down AFTER UPDATE OF unread ON thread_folders WHEN OLD.unread = 1 AND NEW.unread = 0 BEGIN
  UPDATE folder_unread SET n = n - 1 WHERE account_id = OLD.account_id AND folder = OLD.folder;
  DELETE FROM folder_unread WHERE account_id = OLD.account_id AND folder = OLD.folder AND n <= 0;
END;
-- a mailbox from before has its Gmail labels as memberships after the upgrade, a slice of threads at a time
-- (folders.ts rebuildFolders; Codex R13: a million rows in the migration's one transaction stalled the open)
CREATE TABLE folder_backfill (after_message_id INTEGER NOT NULL);
-- an ID-less message's twins (the same envelope under any key), found by exactly that (Codex R20); a Message-ID's
-- by it and the envelope (Codex R27: a reused Message-ID's every message never scanned; the old index was its prefix)
CREATE INDEX messages_twins ON messages(account_id, from_email, date, size, subject) WHERE rfc_message_id IS NULL;
DROP INDEX messages_rfc;
CREATE INDEX messages_rfc ON messages(account_id, rfc_message_id, from_email, date, size, subject) WHERE rfc_message_id IS NOT NULL;
INSERT INTO folder_backfill (after_message_id) SELECT 0 WHERE EXISTS (SELECT 1 FROM messages WHERE gmail_labels IS NOT NULL);
`;

const SCHEMA_V1 = /* sql */ `
CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('imap', 'gmail')),
  email TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'indigo',
  provider_config TEXT NOT NULL DEFAULT '{}',
  secret_ref TEXT,
  sync_state TEXT NOT NULL DEFAULT '{}',
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE threads (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider_thread_id TEXT,
  subject TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT '',
  last_date INTEGER NOT NULL DEFAULT 0,
  last_from_name TEXT NOT NULL DEFAULT '',
  last_from_email TEXT NOT NULL DEFAULT '',
  message_count INTEGER NOT NULL DEFAULT 0,
  unread_count INTEGER NOT NULL DEFAULT 0,
  has_attachments INTEGER NOT NULL DEFAULT 0,
  is_starred INTEGER NOT NULL DEFAULT 0,
  in_inbox INTEGER NOT NULL DEFAULT 0,
  has_sent INTEGER NOT NULL DEFAULT 0,
  in_trash INTEGER NOT NULL DEFAULT 0,
  in_spam INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX threads_provider ON threads(account_id, provider_thread_id) WHERE provider_thread_id IS NOT NULL;

-- view indexes (global + per account)
CREATE INDEX threads_inbox      ON threads(last_date DESC, id DESC) WHERE in_inbox = 1;
CREATE INDEX threads_acct_inbox ON threads(account_id, last_date DESC, id DESC) WHERE in_inbox = 1;
CREATE INDEX threads_all        ON threads(last_date DESC, id DESC) WHERE in_trash = 0 AND in_spam = 0;
CREATE INDEX threads_acct_all   ON threads(account_id, last_date DESC, id DESC) WHERE in_trash = 0 AND in_spam = 0;
CREATE INDEX threads_archive    ON threads(last_date DESC, id DESC) WHERE in_inbox = 0 AND in_trash = 0 AND in_spam = 0;
CREATE INDEX threads_acct_archive ON threads(account_id, last_date DESC, id DESC) WHERE in_inbox = 0 AND in_trash = 0 AND in_spam = 0;
CREATE INDEX threads_starred    ON threads(last_date DESC, id DESC) WHERE is_starred = 1 AND in_trash = 0 AND in_spam = 0;
CREATE INDEX threads_sent       ON threads(last_date DESC, id DESC) WHERE has_sent = 1 AND in_trash = 0 AND in_spam = 0;
CREATE INDEX threads_trash      ON threads(last_date DESC, id DESC) WHERE in_trash = 1;
CREATE INDEX threads_spam       ON threads(last_date DESC, id DESC) WHERE in_spam = 1 AND in_trash = 0;
CREATE INDEX threads_order      ON threads(last_date DESC, id DESC);
CREATE INDEX threads_unread_inbox ON threads(account_id) WHERE in_inbox = 1 AND unread_count > 0;

CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  provider_msg_id TEXT,
  rfc_message_id TEXT,
  in_reply_to TEXT,
  references_json TEXT NOT NULL DEFAULT '[]',
  from_name TEXT NOT NULL DEFAULT '',
  from_email TEXT NOT NULL DEFAULT '',
  from_domain TEXT NOT NULL DEFAULT '',
  from_name_norm TEXT NOT NULL DEFAULT '',
  to_json TEXT NOT NULL DEFAULT '[]',
  cc_json TEXT NOT NULL DEFAULT '[]',
  bcc_json TEXT NOT NULL DEFAULT '[]',
  recipients_text TEXT NOT NULL DEFAULT '',
  recipients_norm TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  subject_norm TEXT NOT NULL DEFAULT '',
  date INTEGER NOT NULL,
  snippet TEXT NOT NULL DEFAULT '',
  body_text TEXT,
  body_html TEXT,
  -- last BODY_TAIL_TOKENS normalized tokens, space-joined (exact body endsWith in SQL)
  body_tail_norm TEXT NOT NULL DEFAULT '',
  body_state TEXT NOT NULL DEFAULT 'none' CHECK (body_state IN ('none', 'partial', 'full')),
  list_id TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  is_starred INTEGER NOT NULL DEFAULT 0,
  in_inbox INTEGER NOT NULL DEFAULT 0,
  is_sent INTEGER NOT NULL DEFAULT 0,
  is_draft INTEGER NOT NULL DEFAULT 0,
  is_trash INTEGER NOT NULL DEFAULT 0,
  is_spam INTEGER NOT NULL DEFAULT 0,
  has_attachments INTEGER NOT NULL DEFAULT 0,
  gmail_labels TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX messages_provider ON messages(account_id, provider_msg_id) WHERE provider_msg_id IS NOT NULL;
CREATE INDEX messages_thread ON messages(thread_id, date, id);
CREATE INDEX messages_rfc ON messages(account_id, rfc_message_id) WHERE rfc_message_id IS NOT NULL;
CREATE INDEX messages_from ON messages(from_email);
CREATE INDEX messages_domain ON messages(from_domain);
CREATE INDEX messages_list ON messages(list_id) WHERE list_id IS NOT NULL;
CREATE INDEX messages_date ON messages(date);
CREATE INDEX messages_body_pending ON messages(account_id, date DESC) WHERE body_state != 'full';

-- who references whom (threading out-of-order arrivals)
CREATE TABLE message_refs (
  account_id INTEGER NOT NULL,
  ref TEXT NOT NULL,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY (account_id, ref, message_id)
) WITHOUT ROWID;
CREATE INDEX message_refs_msg ON message_refs(message_id);

-- IMAP identity: (mailbox, uidvalidity, uid). A message may live in several mailboxes.
CREATE TABLE message_locations (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL,
  mailbox TEXT NOT NULL,
  uidvalidity INTEGER NOT NULL,
  uid INTEGER NOT NULL,
  flags TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (message_id, mailbox)
);
CREATE UNIQUE INDEX message_locations_uid ON message_locations(account_id, mailbox, uidvalidity, uid);

CREATE TABLE attachments (
  id INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  content_id TEXT,
  provider_ref TEXT
);
CREATE INDEX attachments_message ON attachments(message_id);

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE thread_categories (
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  added_by TEXT NOT NULL DEFAULT 'user' CHECK (added_by IN ('user', 'filter', 'agent', 'suggestion')),
  added_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (thread_id, category_id)
) WITHOUT ROWID;
CREATE INDEX thread_categories_c ON thread_categories(category_id, thread_id);

CREATE TABLE filters (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL CHECK (source IN ('manual', 'ai', 'learned')),
  rule_json TEXT NOT NULL,
  learned_key TEXT,
  hits INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_applied_at INTEGER
);

-- prevents applying the same filter twice to a message (e.g. re-evaluation when bodies arrive)
CREATE TABLE filter_applications (
  filter_id INTEGER NOT NULL REFERENCES filters(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  applied_at INTEGER NOT NULL,
  PRIMARY KEY (filter_id, message_id)
) WITHOUT ROWID;

CREATE TABLE ops (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  target_json TEXT NOT NULL DEFAULT '{}',
  payload_json TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'succeeded', 'failed', 'unknown')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX ops_ready ON ops(state, next_attempt_at) WHERE state IN ('queued', 'running');
CREATE INDEX ops_account ON ops(account_id, seq);

CREATE TABLE user_actions (
  id INTEGER PRIMARY KEY,
  thread_id INTEGER,
  action TEXT NOT NULL,
  from_email TEXT NOT NULL,
  from_domain TEXT NOT NULL,
  list_id TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX user_actions_at ON user_actions(at);

CREATE TABLE dismissed_suggestions (
  key TEXT PRIMARY KEY,
  at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE drafts (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_json TEXT NOT NULL DEFAULT '[]',
  cc_json TEXT NOT NULL DEFAULT '[]',
  subject TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  in_reply_to_message_id INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
) WITHOUT ROWID;

-- encrypted blobs (safeStorage); plaintext never touches disk
CREATE TABLE secrets (
  name TEXT PRIMARY KEY,
  blob BLOB NOT NULL
) WITHOUT ROWID;

-- External-content FTS over a view. The triggers below must project exactly
-- the same expressions as the view, or 'delete' commands corrupt the index.
CREATE VIEW messages_fts_src AS
  SELECT id,
         subject,
         from_name || ' ' || from_email AS from_text,
         recipients_text AS recipients,
         coalesce(body_text, '') AS body
  FROM messages;

CREATE VIRTUAL TABLE messages_fts USING fts5(
  subject, from_text, recipients, body,
  content = 'messages_fts_src',
  content_rowid = 'id',
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);

CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  VALUES (new.id, new.subject, new.from_name || ' ' || new.from_email, new.recipients_text, coalesce(new.body_text, ''));
END;

CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_text, recipients, body)
  VALUES ('delete', old.id, old.subject, old.from_name || ' ' || old.from_email, old.recipients_text, coalesce(old.body_text, ''));
END;

CREATE TRIGGER messages_fts_au AFTER UPDATE OF subject, from_name, from_email, recipients_text, body_text ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_text, recipients, body)
  VALUES ('delete', old.id, old.subject, old.from_name || ' ' || old.from_email, old.recipients_text, coalesce(old.body_text, ''));
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  VALUES (new.id, new.subject, new.from_name || ' ' || new.from_email, new.recipients_text, coalesce(new.body_text, ''));
END;
`;

/**
 * v2: index of which messages each unsettled op targets. Superseding older ops
 * and the sync's pending-op guard become indexed lookups instead of scanning
 * and JSON-parsing every queued op (quadratic when many ops pile up offline).
 */
const OP_TARGETS_V2 = /* sql */ `
CREATE TABLE op_targets (
  op_id TEXT NOT NULL REFERENCES ops(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL,
  grp TEXT NOT NULL,
  PRIMARY KEY (op_id, message_id)
) WITHOUT ROWID;
CREATE INDEX op_targets_msg ON op_targets(message_id, grp);
INSERT OR IGNORE INTO op_targets (op_id, message_id, grp)
  SELECT o.id, j.value,
         CASE WHEN o.kind IN ('markRead','markUnread') THEN 'read'
              WHEN o.kind IN ('star','unstar') THEN 'star'
              WHEN o.kind IN ('archive','trash','spam','notSpam','moveToInbox') THEN 'location'
              ELSE o.kind END
  FROM ops o, json_each(o.target_json, '$.messageIds') j
  WHERE o.state IN ('queued', 'running');
`;

/**
 * v3: owner identity, AI secret rename, and local mode for existing installs.
 * - The owner (the "Terno account") is separate from mailboxes: removing its
 *   mailbox only clears account_id. Existing installs adopt their earliest
 *   non-demo account, flagged {"migrated":true} so a future cloud can confirm it.
 * - New installs default to local mode; an install that already has accounts or
 *   settings keeps today's behaviour (localMode:false) until the user opts in.
 */
const OWNER_V3 = /* sql */ `
CREATE TABLE owner (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL CHECK (provider IN ('gmail', 'imap')),
  verified_by TEXT NOT NULL CHECK (verified_by IN ('google_oauth', 'imap_login')),
  evidence_json TEXT NOT NULL DEFAULT '{}',
  verified_at INTEGER,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  cloud_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE owner_history (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  provider TEXT NOT NULL,
  verified_by TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  verified_at INTEGER,
  replaced_at INTEGER NOT NULL,
  reason TEXT NOT NULL
);
INSERT INTO owner (id, user_id, email, display_name, provider, verified_by, evidence_json, verified_at, account_id, created_at, updated_at)
  SELECT 1,
         lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(6))),
         email, display_name, kind,
         CASE kind WHEN 'gmail' THEN 'google_oauth' ELSE 'imap_login' END,
         '{"migrated":true}', created_at, id, created_at, created_at
  FROM accounts
  WHERE coalesce(json_extract(provider_config, '$.demo'), 0) = 0
  ORDER BY created_at, id
  LIMIT 1;

UPDATE secrets SET name = 'ai:anthropic:apiKey' WHERE name = 'anthropicApiKey';

INSERT INTO settings (key, value_json)
  SELECT 'app', '{}' WHERE NOT EXISTS (SELECT 1 FROM settings WHERE key = 'app') AND EXISTS (SELECT 1 FROM accounts);
UPDATE settings SET value_json = json_set(value_json, '$.localMode', json('false')) WHERE key = 'app';
`;

/**
 * v4: smart categorization (plan 02).
 * - thread_categories is rebuilt (a CHECK can't be altered) to allow 'auto' and
 *   'bulk' and to record the batch an add belongs to (undo). Only its own index
 *   is recreated: no trigger, view or FTS object references it.
 * - cls_examples is the training source of truth, removals included (label -1).
 * - cls_decisions holds suggestions and auto outcomes (safety valve, undo).
 */
const CATEGORIZATION_V4 = /* sql */ `
CREATE TABLE thread_categories_new (
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  added_by TEXT NOT NULL DEFAULT 'user' CHECK (added_by IN ('user', 'filter', 'agent', 'suggestion', 'auto', 'bulk')),
  added_at INTEGER NOT NULL DEFAULT 0,
  batch_id INTEGER,
  PRIMARY KEY (thread_id, category_id)
) WITHOUT ROWID;
INSERT INTO thread_categories_new (thread_id, category_id, added_by, added_at)
  SELECT thread_id, category_id, added_by, added_at FROM thread_categories;
DROP TABLE thread_categories;
ALTER TABLE thread_categories_new RENAME TO thread_categories;
CREATE INDEX thread_categories_c ON thread_categories(category_id, thread_id);
CREATE INDEX thread_categories_batch ON thread_categories(batch_id) WHERE batch_id IS NOT NULL;

ALTER TABLE categories ADD COLUMN auto_apply INTEGER NOT NULL DEFAULT 1;

-- labeled examples; features = hashed feature vector (core/categorize encodeFeatures)
CREATE TABLE cls_examples (
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  label INTEGER NOT NULL CHECK (label IN (-1, 1)),
  weight REAL NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('user', 'suggestion', 'bulk', 'agent', 'removal', 'reject')),
  at INTEGER NOT NULL,
  sender TEXT NOT NULL DEFAULT '',
  -- 0 for bulk adds past the per-sender content cap: they teach identity only
  content INTEGER NOT NULL DEFAULT 1,
  batch_id INTEGER,
  features BLOB NOT NULL,
  PRIMARY KEY (thread_id, category_id)
) WITHOUT ROWID;
CREATE INDEX cls_examples_cat ON cls_examples(category_id, label);
CREATE INDEX cls_examples_sender ON cls_examples(category_id, sender, at);
-- bulk adds that teach content: at most BULK_CONTENT_CAP per (category, sender), so the cap check is bounded
CREATE INDEX cls_examples_bulk_content ON cls_examples(category_id, sender) WHERE source = 'bulk' AND content = 1;
-- removals are few: the sender back-off reads them once per ingestion slice
CREATE INDEX cls_examples_removals ON cls_examples(at) WHERE label < 0;

CREATE TABLE cls_decisions (
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('auto', 'suggest')),
  p REAL NOT NULL,
  explain_json TEXT NOT NULL,
  at INTEGER NOT NULL,
  outcome TEXT CHECK (outcome IN ('kept', 'reverted', 'accepted', 'rejected')),
  PRIMARY KEY (thread_id, category_id)
) WITHOUT ROWID;
CREATE INDEX cls_decisions_pending ON cls_decisions(category_id, at) WHERE kind = 'suggest' AND outcome IS NULL;
-- safety valve: matured outcomes only (read per ingestion slice); pending ones mature at idle
CREATE INDEX cls_decisions_outcomes ON cls_decisions(category_id, outcome) WHERE kind = 'auto' AND outcome IS NOT NULL;
CREATE INDEX cls_decisions_maturing ON cls_decisions(at) WHERE kind = 'auto' AND outcome IS NULL;

CREATE TABLE cat_batches (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  scope_json TEXT NOT NULL,
  added INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  undone_at INTEGER
);

CREATE TABLE cls_snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  features_v INTEGER NOT NULL,
  built_at INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  blob BLOB NOT NULL
);
`;

/**
 * v5: the ⌥-move journal. A move commits its memberships in one transaction
 * and keeps here what it overwrote (source rows with their origin and batch,
 * both categories' examples as training replaces them, decision outcomes) plus per-thread progress of
 * the training it applies afterwards in slices. Undo reads it back.
 */
const MOVES_V5 = `
CREATE TABLE cat_move_threads (
  batch_id INTEGER NOT NULL REFERENCES cat_batches(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  -- 1: not in the destination before the move
  added INTEGER NOT NULL,
  -- 1: was in the source (it gets a removal example)
  moved INTEGER NOT NULL DEFAULT 0,
  -- training (after the move) or example restore (after its undo) done for this thread
  done INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (batch_id, thread_id)
) WITHOUT ROWID;
CREATE TABLE cat_move_rows (
  batch_id INTEGER NOT NULL REFERENCES cat_batches(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  added_by TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  prev_batch_id INTEGER,
  PRIMARY KEY (batch_id, thread_id)
) WITHOUT ROWID;
CREATE TABLE cat_move_examples (
  batch_id INTEGER NOT NULL REFERENCES cat_batches(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  category_id INTEGER NOT NULL,
  label INTEGER NOT NULL,
  weight REAL NOT NULL,
  source TEXT NOT NULL,
  at INTEGER NOT NULL,
  sender TEXT NOT NULL,
  content INTEGER NOT NULL,
  example_batch_id INTEGER,
  features BLOB NOT NULL,
  PRIMARY KEY (batch_id, thread_id, category_id)
) WITHOUT ROWID;
CREATE TABLE cat_move_decisions (
  batch_id INTEGER NOT NULL REFERENCES cat_batches(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  category_id INTEGER NOT NULL,
  outcome TEXT,
  PRIMARY KEY (batch_id, thread_id, category_id)
) WITHOUT ROWID;
`;

/**
 * The FTS5 index over messages + message_bodies. Its rows are the projection
 * (subject, "from_name from_email", recipients, body or ''); every 'delete'
 * command must repeat exactly what is indexed, so:
 * - ingestion writes a message's body row before the message itself, and the
 *   message's insert indexes it with that body (one index write per message);
 * - subject/sender/recipient edits reindex with the current body;
 * - a body arriving, changing or going away reindexes its message (if the
 *   message exists: a body written ahead of its message is indexed with it);
 * - deleting a message (also through cascades) deletes its indexed row with
 *   the body still in place, then the body row.
 */
const FTS_SRC_VIEW = /* sql */ `
CREATE VIEW messages_fts_src AS
  SELECT m.id,
         m.subject,
         m.from_name || ' ' || m.from_email AS from_text,
         m.recipients_text AS recipients,
         coalesce(b.body_text, '') AS body
  FROM messages m LEFT JOIN message_bodies b ON b.message_id = m.id;
`;

/**
 * The FTS triggers over messages + message_bodies. With `mark` (v7) they also
 * mark the message dirty for the search outbox: one trigger program per row
 * instead of two. Inserts are the exception: ingestMessages, their only
 * writer, marks a whole slice in one statement.
 */
function ftsTriggers(mark: boolean): string {
  const dirty = (id: string) => (mark ? `\n  INSERT OR IGNORE INTO search_dirty (kind, id) VALUES (0, ${id});` : "");
  // setMessageBody upserts bodies: its conflict clause would override OR IGNORE inside these triggers
  const dirtyBody = (id: string) => (mark ? `\n  INSERT INTO search_dirty (kind, id) SELECT 0, ${id} WHERE NOT EXISTS (SELECT 1 FROM search_dirty WHERE kind = 0 AND id = ${id});` : "");
  return /* sql */ `
CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  VALUES (new.id, new.subject, new.from_name || ' ' || new.from_email, new.recipients_text,
          coalesce((SELECT body_text FROM message_bodies WHERE message_id = new.id), ''));
END;

CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_text, recipients, body)
  VALUES ('delete', old.id, old.subject, old.from_name || ' ' || old.from_email, old.recipients_text,
          coalesce((SELECT body_text FROM message_bodies WHERE message_id = old.id), ''));
  DELETE FROM message_bodies WHERE message_id = old.id;${dirty("old.id")}
END;

CREATE TRIGGER messages_fts_au AFTER UPDATE OF subject, from_name, from_email, recipients_text ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_text, recipients, body)
  VALUES ('delete', old.id, old.subject, old.from_name || ' ' || old.from_email, old.recipients_text,
          coalesce((SELECT body_text FROM message_bodies WHERE message_id = old.id), ''));
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  VALUES (new.id, new.subject, new.from_name || ' ' || new.from_email, new.recipients_text,
          coalesce((SELECT body_text FROM message_bodies WHERE message_id = new.id), ''));${dirty("new.id")}
END;

CREATE TRIGGER message_bodies_fts_ai AFTER INSERT ON message_bodies
WHEN coalesce(new.body_text, '') != '' AND EXISTS (SELECT 1 FROM messages WHERE id = new.message_id) BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_text, recipients, body)
  SELECT 'delete', m.id, m.subject, m.from_name || ' ' || m.from_email, m.recipients_text, '' FROM messages m WHERE m.id = new.message_id;
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  SELECT m.id, m.subject, m.from_name || ' ' || m.from_email, m.recipients_text, new.body_text FROM messages m WHERE m.id = new.message_id;${dirtyBody("new.message_id")}
END;

CREATE TRIGGER message_bodies_fts_au AFTER UPDATE OF body_text ON message_bodies
WHEN coalesce(old.body_text, '') != coalesce(new.body_text, '') AND EXISTS (SELECT 1 FROM messages WHERE id = new.message_id) BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_text, recipients, body)
  SELECT 'delete', m.id, m.subject, m.from_name || ' ' || m.from_email, m.recipients_text, coalesce(old.body_text, '') FROM messages m WHERE m.id = new.message_id;
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  SELECT m.id, m.subject, m.from_name || ' ' || m.from_email, m.recipients_text, coalesce(new.body_text, '') FROM messages m WHERE m.id = new.message_id;${dirtyBody("new.message_id")}
END;

CREATE TRIGGER message_bodies_fts_ad AFTER DELETE ON message_bodies
WHEN coalesce(old.body_text, '') != '' AND EXISTS (SELECT 1 FROM messages WHERE id = old.message_id) BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_text, recipients, body)
  SELECT 'delete', m.id, m.subject, m.from_name || ' ' || m.from_email, m.recipients_text, old.body_text FROM messages m WHERE m.id = old.message_id;
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  SELECT m.id, m.subject, m.from_name || ' ' || m.from_email, m.recipients_text, '' FROM messages m WHERE m.id = old.message_id;${dirtyBody("old.message_id")}
END;
`;
}

/**
 * v6: bodies move to message_bodies, so list, search and rule scans walk a
 * messages table without the bulk of the text (page-cache fit on the web).
 * The index content is unchanged (same projection), so it isn't rebuilt;
 * only the view and triggers are replaced. body_tail_norm and body_state stay
 * on messages. Messages without a body have no row.
 */
const BODIES_V6 = /* sql */ `
DROP TRIGGER messages_fts_ai;
DROP TRIGGER messages_fts_ad;
DROP TRIGGER messages_fts_au;
DROP VIEW messages_fts_src;

CREATE TABLE message_bodies (
  message_id INTEGER PRIMARY KEY,
  body_text TEXT,
  body_html TEXT
);
INSERT INTO message_bodies (message_id, body_text, body_html)
  SELECT id, body_text, body_html FROM messages WHERE body_text IS NOT NULL OR body_html IS NOT NULL;
ALTER TABLE messages DROP COLUMN body_text;
ALTER TABLE messages DROP COLUMN body_html;
${FTS_SRC_VIEW}${ftsTriggers(false)}`;

/**
 * v7: the search outbox (plans 03/04 reconciliation). Triggers mark the
 * messages and threads whose search projection may have changed, on every
 * table that feeds it (messages, bodies, threads, category membership),
 * cascades included; the before-commit finalizer (outbox.ts) turns them into
 * one revisioned batch of absolute projections or tombstones in the same
 * transaction. The epoch identifies this database's log.
 * Any future rebuild of these tables must recreate their triggers, and new
 * messages and thread aggregates must keep being written by ingestMessages
 * and recomputeThreads.
 */
const OUTBOX_V7 = /* sql */ `
CREATE TABLE search_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  epoch TEXT NOT NULL,
  seq INTEGER NOT NULL,
  -- size of the retained log
  bytes INTEGER NOT NULL DEFAULT 0
);
INSERT INTO search_state (id, epoch, seq) VALUES (1, lower(hex(randomblob(16))), 0);

CREATE TABLE search_outbox (
  seq INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  -- JSON IndexChange[]
  changes TEXT NOT NULL
);

-- 0: message, 1: thread. Empty outside a transaction.
CREATE TABLE search_dirty (
  kind INTEGER NOT NULL,
  id INTEGER NOT NULL,
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;

-- a rebuild in progress keeps the log from its start revision
CREATE TABLE search_leases (
  id INTEGER PRIMARY KEY,
  from_seq INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- messages and bodies are marked by their FTS triggers (recreated below) and message inserts by
-- ingestMessages; these columns don't reach FTS
CREATE TRIGGER search_dirty_messages_au AFTER UPDATE OF thread_id, account_id, date, has_attachments, body_state ON messages BEGIN
  INSERT OR IGNORE INTO search_dirty (kind, id) VALUES (0, new.id);
END;
-- thread inserts and aggregate updates all go through recomputeThreads, which marks what it wrote in one
-- statement (a trigger on threads would cost every per-thread UPDATE); deletes, cascades included, here:
CREATE TRIGGER search_dirty_threads_ad AFTER DELETE ON threads BEGIN
  INSERT OR IGNORE INTO search_dirty (kind, id) VALUES (1, old.id);
END;
CREATE TRIGGER search_dirty_categories_ai AFTER INSERT ON thread_categories BEGIN
  INSERT OR IGNORE INTO search_dirty (kind, id) VALUES (1, new.thread_id);
END;
CREATE TRIGGER search_dirty_categories_ad AFTER DELETE ON thread_categories BEGIN
  INSERT OR IGNORE INTO search_dirty (kind, id) VALUES (1, old.thread_id);
END;
CREATE TRIGGER search_dirty_categories_au AFTER UPDATE OF thread_id, category_id ON thread_categories BEGIN
  INSERT OR IGNORE INTO search_dirty (kind, id) VALUES (1, old.thread_id);
  INSERT OR IGNORE INTO search_dirty (kind, id) VALUES (1, new.thread_id);
END;

DROP TRIGGER messages_fts_ai;
DROP TRIGGER messages_fts_ad;
DROP TRIGGER messages_fts_au;
DROP TRIGGER message_bodies_fts_ai;
DROP TRIGGER message_bodies_fts_au;
DROP TRIGGER message_bodies_fts_ad;
${ftsTriggers(true)}
`;

/**
 * v8: moves are exclusive (a thread leaves every other category), so the
 * move journal keeps each removed row with its category. Rows of earlier
 * moves came from the batch's single source.
 */
/**
 * v9: drafts carry their conversation, mode, Bcc, the forwarded message, the
 * quote apart from what the user writes, their open/collapsed state and a
 * revision. Existing drafts are format 1 (bodyText holds everything, quote
 * included) and get their conversation from the message they reply to.
 */
const DRAFTS_V9 = `
ALTER TABLE drafts ADD COLUMN thread_id INTEGER REFERENCES threads(id) ON DELETE SET NULL;
ALTER TABLE drafts ADD COLUMN format INTEGER NOT NULL DEFAULT 1;
ALTER TABLE drafts ADD COLUMN mode TEXT NOT NULL DEFAULT 'new';
ALTER TABLE drafts ADD COLUMN bcc_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE drafts ADD COLUMN subject_edited INTEGER NOT NULL DEFAULT 0;
ALTER TABLE drafts ADD COLUMN quoted_text TEXT NOT NULL DEFAULT '';
ALTER TABLE drafts ADD COLUMN include_quote INTEGER NOT NULL DEFAULT 0;
ALTER TABLE drafts ADD COLUMN forward_of_message_id INTEGER;
ALTER TABLE drafts ADD COLUMN ui_state TEXT NOT NULL DEFAULT 'open';
ALTER TABLE drafts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
UPDATE drafts SET mode = 'reply', thread_id = (SELECT thread_id FROM messages WHERE messages.id = drafts.in_reply_to_message_id)
  WHERE in_reply_to_message_id IS NOT NULL;
CREATE INDEX drafts_thread ON drafts(thread_id);
`;

const EXCLUSIVE_MOVES_V8 = `
CREATE TABLE cat_move_rows_v8 (
  batch_id INTEGER NOT NULL REFERENCES cat_batches(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  category_id INTEGER NOT NULL,
  added_by TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  prev_batch_id INTEGER,
  PRIMARY KEY (batch_id, thread_id, category_id)
) WITHOUT ROWID;
INSERT INTO cat_move_rows_v8 (batch_id, thread_id, category_id, added_by, added_at, prev_batch_id)
  SELECT r.batch_id, r.thread_id, b.scope_json ->> '$.from', r.added_by, r.added_at, r.prev_batch_id
  FROM cat_move_rows r JOIN cat_batches b ON b.id = r.batch_id WHERE b.scope_json ->> '$.from' IS NOT NULL;
DROP TABLE cat_move_rows;
ALTER TABLE cat_move_rows_v8 RENAME TO cat_move_rows;
`;

/**
 * v10: every op takes the next global sequence number (max(seq) + 1); without
 * an index on seq that read scanned every op, so a bulk action queueing
 * thousands paid for all the earlier ones on each insert. And "select all N"
 * pages an account's threads by id: the account indexes are by date.
 */
const OPS_SEQ_V10 = `
CREATE INDEX ops_seq ON ops(seq);
CREATE INDEX threads_account_id ON threads(account_id, id);
`;

/**
 * v11: the unread filter (plan 12). The unread threads by date, carrying
 * every column a view or an account narrows by: a filtered page walks it and
 * tests those in the index, reading only the rows it returns. A view's date
 * index read a table row per thread (an archive of read mail: all of them).
 * And the same by id, for "select all N" pages of a filtered view (they walk
 * ids in order: the whole mailbox, for a few unread threads).
 */
const UNREAD_V11 = `
CREATE INDEX threads_unread ON threads(last_date DESC, id DESC, account_id, in_inbox, in_trash, in_spam, is_starred, has_sent) WHERE unread_count > 0;
CREATE INDEX threads_unread_id ON threads(id, account_id, in_inbox, in_trash, in_spam, is_starred, has_sent) WHERE unread_count > 0;
`;

/**
 * v12: the quick filters (plan 15), shaped like v11: threads with
 * attachments and starred threads, by date (pages) and by id (scopes),
 * carrying the columns a view or an account narrows by. Starred gets its own
 * pair because threads_starred leaves out trash and spam.
 */
const FILTERS_V12 = `
CREATE INDEX threads_attach ON threads(last_date DESC, id DESC, account_id, in_inbox, in_trash, in_spam, is_starred, has_sent) WHERE has_attachments = 1;
CREATE INDEX threads_attach_id ON threads(id, account_id, in_inbox, in_trash, in_spam, is_starred, has_sent) WHERE has_attachments = 1;
CREATE INDEX threads_starred_f ON threads(last_date DESC, id DESC, account_id, in_inbox, in_trash, in_spam, has_sent) WHERE is_starred = 1;
CREATE INDEX threads_starred_f_id ON threads(id, account_id, in_inbox, in_trash, in_spam, has_sent) WHERE is_starred = 1;
`;

/**
 * v13: rich drafts (plan 16). The written part as mail HTML beside its
 * plain-text alternative; existing drafts are plain ('') and open as their text.
 */
const RICH_DRAFTS_V13 = `
ALTER TABLE drafts ADD COLUMN body_html TEXT NOT NULL DEFAULT '';
`;

/**
 * v14: People and "waiting for your reply" (plan 17). Two thread facts that
 * recomputeThreads keeps with the other aggregates (person NULL: not computed
 * yet), the bulk headers seen at ingest, and the addresses you send from or
 * have written to. Nothing is rewritten here: a background backfill fills
 * them in slices (facts.ts), its progress in settings, its queue the pending
 * index. The filters' indexes are shaped like v11/v12's.
 */
const PEOPLE_V14 = `
ALTER TABLE threads ADD COLUMN person INTEGER;
ALTER TABLE threads ADD COLUMN waiting_since INTEGER;
ALTER TABLE messages ADD COLUMN is_bulk INTEGER NOT NULL DEFAULT 0;
CREATE TABLE correspondents (
  email TEXT PRIMARY KEY,
  -- you send from it (an account's address is yours without a row)
  own INTEGER NOT NULL DEFAULT 0,
  -- you have sent mail to it
  written INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE INDEX correspondents_own ON correspondents(email) WHERE own = 1;
CREATE INDEX threads_people ON threads(last_date DESC, id DESC, account_id, in_inbox, in_trash, in_spam, is_starred, has_sent) WHERE person = 1;
CREATE INDEX threads_people_id ON threads(id, account_id, in_inbox, in_trash, in_spam, is_starred, has_sent) WHERE person = 1;
CREATE INDEX threads_waiting ON threads(last_date DESC, id DESC, waiting_since, account_id, in_inbox, in_trash, in_spam, is_starred, has_sent) WHERE waiting_since IS NOT NULL;
CREATE INDEX threads_waiting_id ON threads(id, waiting_since, account_id, in_inbox, in_trash, in_spam, is_starred, has_sent) WHERE waiting_since IS NOT NULL;
-- the greeting's count: the inbox's waiting threads by date, their accounts in the index (a range of the window, nothing else read)
CREATE INDEX threads_waiting_inbox ON threads(waiting_since, account_id) WHERE in_inbox = 1 AND waiting_since IS NOT NULL;
CREATE INDEX threads_facts_pending ON threads(last_date DESC, id DESC) WHERE person IS NULL;
-- a local copy whose send failed answers nobody: found by its message, not by reading every op ever run
CREATE INDEX ops_failed_sends ON ops(json_extract(target_json, '$.messageIds[0]')) WHERE kind = 'send' AND state = 'failed';
INSERT OR REPLACE INTO settings (key, value_json)
  SELECT 'facts_backfill', CASE WHEN EXISTS (SELECT 1 FROM threads) THEN '{"phase":"senders","after":0}' ELSE '{"phase":"done"}' END;
`;

const ATTACHMENTS_V16 = `
ALTER TABLE messages ADD COLUMN attachments_captured INTEGER NOT NULL DEFAULT 0;
CREATE INDEX messages_attachment_pending ON messages(account_id, id) WHERE attachments_captured = 0 AND provider_msg_id IS NOT NULL;
ALTER TABLE drafts ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE attachments ADD COLUMN asset_id TEXT;
CREATE TABLE attachment_assets (
 id TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, content_id TEXT,
 received INTEGER NOT NULL DEFAULT 0, chunks INTEGER NOT NULL DEFAULT 0, complete INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX attachment_assets_account ON attachment_assets(account_id, created_at);
CREATE TABLE attachment_chunks (
 id TEXT PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES attachment_assets(id) ON DELETE CASCADE, position INTEGER NOT NULL, size INTEGER NOT NULL
);
CREATE INDEX attachment_chunks_asset ON attachment_chunks(asset_id, position);
CREATE TABLE attachment_bytes (chunk_id TEXT PRIMARY KEY REFERENCES attachment_chunks(id) ON DELETE CASCADE, data_base64 TEXT NOT NULL);
CREATE TABLE attachment_links (
 id TEXT PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES attachment_assets(id) ON DELETE CASCADE,
 draft_id INTEGER REFERENCES drafts(id) ON DELETE CASCADE,
 message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE,
 op_id TEXT REFERENCES ops(id) ON DELETE CASCADE
);
CREATE INDEX attachment_links_asset ON attachment_links(asset_id);
CREATE INDEX attachment_links_draft ON attachment_links(draft_id);
CREATE INDEX attachment_links_message ON attachment_links(message_id);
CREATE INDEX attachment_links_op ON attachment_links(op_id);
`;

/** v41: where an unread thread is counted besides the Inbox: Archive (1), Spam (2), else NULL (a trashed message is never unread) */
export const unreadSlot = (r: string) => `(CASE WHEN ${r}.unread_count > 0 AND ${r}.in_trash = 0 THEN CASE WHEN ${r}.in_spam = 1 THEN 2 WHEN ${r}.in_inbox = 0 THEN 1 END END)`;
/** a thread the tally holds: all of them, but during the upgrade's backfill only those it has passed (each counted once) */
const tallied = (r: string) => `(${r}.id <= coalesce((SELECT after_id FROM view_unread_backfill), ${r}.id))`;
/** a slot's tally up or down by one (none for a NULL slot); a tally at zero goes, as folder_unread's does */
const slotUp = (r: string) =>
  `INSERT INTO view_unread (account_id, view, n) SELECT ${r}.account_id, ${unreadSlot(r)}, 1 WHERE ${unreadSlot(r)} IS NOT NULL AND ${tallied(r)} ON CONFLICT (account_id, view) DO UPDATE SET n = n + 1;`;
const slotDown = (r: string) =>
  `UPDATE view_unread SET n = n - 1 WHERE account_id = ${r}.account_id AND view = ${unreadSlot(r)} AND ${tallied(r)};
  DELETE FROM view_unread WHERE account_id = ${r}.account_id AND view = ${unreadSlot(r)} AND n <= 0;`;

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: "initial schema", sql: SCHEMA_V1 },
  { version: 2, name: "op target index", sql: OP_TARGETS_V2 },
  { version: 3, name: "owner identity, ai secrets, local mode", sql: OWNER_V3 },
  { version: 4, name: "smart categorization", sql: CATEGORIZATION_V4 },
  { version: 5, name: "move journal", sql: MOVES_V5 },
  { version: 6, name: "message bodies", sql: BODIES_V6 },
  { version: 7, name: "search outbox", sql: OUTBOX_V7 },
  { version: 8, name: "exclusive moves", sql: EXCLUSIVE_MOVES_V8 },
  { version: 9, name: "drafts v2", sql: DRAFTS_V9 },
  { version: 10, name: "ops sequence and account id indexes", sql: OPS_SEQ_V10 },
  { version: 11, name: "unread threads index", sql: UNREAD_V11 },
  { version: 12, name: "quick filter indexes", sql: FILTERS_V12 },
  { version: 13, name: "rich drafts", sql: RICH_DRAFTS_V13 },
  { version: 14, name: "people and waiting for your reply", sql: PEOPLE_V14 },
  { version: 15, name: "reply destinations", sql: "ALTER TABLE messages ADD COLUMN reply_to_json TEXT NOT NULL DEFAULT '[]';" },
  { version: 16, name: "immutable attachment assets", sql: ATTACHMENTS_V16 },
  { version: 17, name: "pending content capture index", sql: `CREATE INDEX messages_capture_pending ON messages(account_id, date DESC, id DESC) WHERE (body_state != 'full' AND attachments_captured != 2) OR attachments_captured = 0;` },
  { version: 18, name: "bounded attachment accounting", sql: `
CREATE TABLE attachment_usage (account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, bytes INTEGER NOT NULL);
INSERT INTO attachment_usage SELECT account_id, sum(size + 1024) FROM attachment_assets GROUP BY account_id;
CREATE TABLE attachment_orphans (asset_id TEXT PRIMARY KEY REFERENCES attachment_assets(id) ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, created_at INTEGER NOT NULL);
CREATE INDEX attachment_orphans_age ON attachment_orphans(account_id, created_at, asset_id);
INSERT INTO attachment_orphans SELECT id, account_id, created_at FROM attachment_assets a WHERE NOT EXISTS (SELECT 1 FROM attachment_links l WHERE l.asset_id = a.id);
CREATE TRIGGER attachment_reserve AFTER INSERT ON attachment_assets BEGIN
 INSERT INTO attachment_usage VALUES (new.account_id, new.size + 1024) ON CONFLICT(account_id) DO UPDATE SET bytes = bytes + new.size + 1024;
 INSERT INTO attachment_orphans VALUES (new.id, new.account_id, new.created_at);
END;
CREATE TRIGGER attachment_release AFTER DELETE ON attachment_assets BEGIN
 UPDATE attachment_usage SET bytes = bytes - old.size - 1024 WHERE account_id = old.account_id;
END;
CREATE TRIGGER attachment_pin AFTER INSERT ON attachment_links BEGIN
 DELETE FROM attachment_orphans WHERE asset_id = new.asset_id;
END;
CREATE TRIGGER attachment_unpin AFTER DELETE ON attachment_links BEGIN
 INSERT OR IGNORE INTO attachment_orphans SELECT id, account_id, created_at FROM attachment_assets a WHERE id = old.asset_id AND NOT EXISTS (SELECT 1 FROM attachment_links l WHERE l.asset_id = a.id);
END;
` },
  { version: 19, name: "attachment Undo grace after last unlink", sql: `
DROP TRIGGER attachment_reserve;
DROP TRIGGER attachment_pin;
DROP TRIGGER attachment_unpin;
DROP TABLE attachment_orphans;
CREATE TABLE attachment_orphans (asset_id TEXT PRIMARY KEY REFERENCES attachment_assets(id) ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, grace_started_at INTEGER);
CREATE INDEX attachment_orphans_age ON attachment_orphans(account_id, grace_started_at, asset_id);
INSERT INTO attachment_orphans SELECT id, account_id, NULL FROM attachment_assets a WHERE NOT EXISTS (SELECT 1 FROM attachment_links l WHERE l.asset_id = a.id);
CREATE TRIGGER attachment_reserve AFTER INSERT ON attachment_assets BEGIN
 INSERT INTO attachment_usage VALUES (new.account_id, new.size + 1024) ON CONFLICT(account_id) DO UPDATE SET bytes = bytes + new.size + 1024;
 INSERT INTO attachment_orphans VALUES (new.id, new.account_id, new.created_at);
END;
CREATE TRIGGER attachment_pin AFTER INSERT ON attachment_links BEGIN
 DELETE FROM attachment_orphans WHERE asset_id = new.asset_id;
END;
CREATE TRIGGER attachment_unpin AFTER DELETE ON attachment_links BEGIN
 INSERT OR IGNORE INTO attachment_orphans SELECT id, account_id, NULL FROM attachment_assets a WHERE id = old.asset_id AND NOT EXISTS (SELECT 1 FROM attachment_links l WHERE l.asset_id = a.id);
END;
` },
  { version: 20, name: "terminal draft identities", sql: `
ALTER TABLE drafts ADD COLUMN generation TEXT NOT NULL DEFAULT '';
CREATE TABLE draft_counter (id INTEGER PRIMARY KEY CHECK(id = 1), last_id INTEGER NOT NULL);
INSERT INTO draft_counter VALUES (1, (SELECT COALESCE(MAX(id), 0) FROM drafts));
` },
  { version: 21, name: "durable authoritative flag ownership", sql: `
CREATE TABLE flag_clocks (account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, protocol_id TEXT NOT NULL, epoch INTEGER NOT NULL, phase INTEGER NOT NULL, upper_seq INTEGER NOT NULL, after_seq INTEGER NOT NULL, after_op TEXT NOT NULL, after_message INTEGER NOT NULL);
CREATE TABLE message_flag_intents (message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE, field TEXT NOT NULL, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, provider_msg_id TEXT NOT NULL, intent_version INTEGER NOT NULL, desired INTEGER NOT NULL, owner_op_id TEXT, barrier_epoch INTEGER NOT NULL, last_observation_epoch INTEGER NOT NULL, pending_count INTEGER NOT NULL, needs_snapshot INTEGER NOT NULL, snapshot_account_id INTEGER, PRIMARY KEY(message_id,field)) WITHOUT ROWID;
CREATE INDEX flag_snapshots ON message_flag_intents(account_id,message_id) WHERE needs_snapshot=1 AND pending_count=0;
CREATE TABLE flag_op_effects (op_id TEXT NOT NULL REFERENCES ops(id) ON DELETE CASCADE, message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE, field TEXT NOT NULL, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, intent_version INTEGER, value INTEGER NOT NULL, active INTEGER NOT NULL, PRIMARY KEY(op_id,message_id,field)) WITHOUT ROWID;
CREATE INDEX flag_effect_message ON flag_op_effects(message_id,field,active);
CREATE INDEX flag_init_ops ON ops(account_id,seq,id);
` },
  { version: 22, name: "current parked flag effect lookup", sql: `
CREATE INDEX flag_effect_parked_current ON flag_op_effects(message_id,field,coalesce(intent_version,0),value) WHERE active=0;
` },
  { version: 23, name: "durable draft source context", sql: `
ALTER TABLE drafts ADD COLUMN show_source_context INTEGER NOT NULL DEFAULT 0 CHECK (show_source_context IN (0, 1));
` },
  { version: 24, name: "an account's own folders (plan 68)", sql: FOLDERS_V24 },
  { version: 25, name: "durable Sent-copy recovery", sql: `
CREATE TABLE send_copies (
  opId TEXT PRIMARY KEY REFERENCES ops(id) ON DELETE CASCADE,
  accountId INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  submission TEXT NOT NULL, copy TEXT NOT NULL, createdAt INTEGER NOT NULL,
  reserved INTEGER NOT NULL, size INTEGER NOT NULL, chunks INTEGER NOT NULL,
  ready INTEGER NOT NULL, mailbox TEXT, uidValidity TEXT, uid INTEGER,
  warning TEXT, retiring INTEGER NOT NULL
);
CREATE INDEX send_copies_account ON send_copies(accountId);
CREATE TABLE send_copy_bytes (
  opId TEXT NOT NULL REFERENCES send_copies(opId) ON DELETE CASCADE,
  position INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(opId,position)
) WITHOUT ROWID;
` },
  { version: 26, name: "reply subject context", sql: `
ALTER TABLE drafts ADD COLUMN reply_context_json TEXT;
` },
  { version: 27, name: "SMTP recipient evidence", sql: `
CREATE TABLE recipient_receipts (opId TEXT PRIMARY KEY REFERENCES ops(id) ON DELETE CASCADE, accountId INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, createdAt INTEGER NOT NULL, charge INTEGER NOT NULL, count INTEGER NOT NULL, parts INTEGER NOT NULL, state TEXT NOT NULL, retired INTEGER NOT NULL, childOpId TEXT, deleteAfter INTEGER NOT NULL);
CREATE INDEX recipient_receipts_account ON recipient_receipts(accountId);
CREATE TABLE recipient_receipt_parts (id TEXT PRIMARY KEY, opId TEXT NOT NULL REFERENCES recipient_receipts(opId) ON DELETE CASCADE, kind TEXT NOT NULL, position INTEGER NOT NULL, data TEXT NOT NULL);
` },
  { version: 28, name: "recipient wire ownership", sql: `
ALTER TABLE send_copies ADD COLUMN copyRequested INTEGER NOT NULL DEFAULT 1;
ALTER TABLE recipient_receipts ADD COLUMN hasRejected INTEGER NOT NULL DEFAULT 0;
ALTER TABLE recipient_receipts ADD COLUMN wireOwnerId TEXT;
UPDATE recipient_receipts SET hasRejected=1 WHERE state='accepted';
` },
  { version: 29, name: "bounded recipient FTS preparation", sql: `
CREATE TABLE recipient_fts_stage (message_id INTEGER PRIMARY KEY, tokens TEXT NOT NULL);
DROP TRIGGER messages_fts_ai;
CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  VALUES (new.id, new.subject, new.from_name || ' ' || new.from_email,
          coalesce((SELECT tokens FROM recipient_fts_stage WHERE message_id=new.id), new.recipients_text),
          coalesce((SELECT body_text FROM message_bodies WHERE message_id=new.id), ''));
END;
` },
  { version: 30, name: "durable IMAP identity holds", sql: `
CREATE TABLE imap_identity_holds (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  owner TEXT
);
CREATE INDEX imap_identity_holds_account ON imap_identity_holds(account_id, message_id);
INSERT INTO imap_identity_holds (message_id, account_id) SELECT m.id, m.account_id FROM messages m JOIN accounts a ON a.id=m.account_id
WHERE a.kind='imap' AND m.provider_msg_id NOT LIKE 'local:%';
` },
  { version: 31, name: "categories hidden from the Inbox (plan 83)", sql: `
ALTER TABLE categories ADD COLUMN show_in_inbox INTEGER NOT NULL DEFAULT 1;
` },
  { version: 32, name: "cover category counts without wide thread reads", sql: `
CREATE INDEX threads_category_counts ON threads(id, unread_count) WHERE in_trash = 0 AND in_spam = 0;
` },
  { version: 33, name: "durable category identities", sql: `
CREATE TABLE category_counter (id INTEGER PRIMARY KEY CHECK(id = 1), last_id INTEGER NOT NULL CHECK(last_id BETWEEN 0 AND 9007199254740991));
INSERT INTO category_counter VALUES (1, (SELECT COALESCE(MAX(id), 0) FROM (
 SELECT id FROM categories
 UNION ALL SELECT category_id FROM cat_move_rows
 UNION ALL SELECT category_id FROM cat_move_examples
 UNION ALL SELECT category_id FROM cat_move_decisions
 UNION ALL SELECT atom FROM cat_batches, json_tree(CASE WHEN json_valid(scope_json) THEN scope_json ELSE '{}' END) WHERE key='from' AND type='integer' AND atom BETWEEN 1 AND 9007199254740991
 UNION ALL SELECT atom FROM filters, json_tree(CASE WHEN json_valid(rule_json) THEN rule_json ELSE '{}' END) WHERE key='categoryId' AND type='integer' AND atom BETWEEN 1 AND 9007199254740991
 UNION ALL SELECT atom FROM settings, json_tree(CASE WHEN json_valid(value_json) THEN value_json ELSE '{}' END) WHERE settings.key='import:pending' AND json_tree.key='categoryId' AND type='integer' AND atom BETWEEN 1 AND 9007199254740991
)));
CREATE TRIGGER category_fresh_id BEFORE INSERT ON categories BEGIN
 SELECT CASE WHEN new.id <= (SELECT last_id FROM category_counter WHERE id=1) OR new.id > 9007199254740991 THEN RAISE(ABORT, 'Category identity is retired or invalid') END;
END;
CREATE TRIGGER category_reserve_id AFTER INSERT ON categories BEGIN
 UPDATE category_counter SET last_id=new.id WHERE id=1;
END;
CREATE TRIGGER category_immutable_id BEFORE UPDATE OF id ON categories WHEN new.id != old.id BEGIN
 SELECT RAISE(ABORT, 'Category identity cannot change');
END;
CREATE TRIGGER category_filter_insert AFTER INSERT ON filters BEGIN
 UPDATE category_counter SET last_id=MAX(last_id, COALESCE((SELECT MAX(atom) FROM json_tree(CASE WHEN json_valid(new.rule_json) THEN new.rule_json ELSE '{}' END) WHERE key='categoryId' AND type='integer' AND atom BETWEEN 1 AND 9007199254740991), 0)) WHERE id=1;
END;
CREATE TRIGGER category_filter_update AFTER UPDATE OF rule_json ON filters BEGIN
 UPDATE category_counter SET last_id=MAX(last_id, COALESCE((SELECT MAX(atom) FROM json_tree(CASE WHEN json_valid(new.rule_json) THEN new.rule_json ELSE '{}' END) WHERE key='categoryId' AND type='integer' AND atom BETWEEN 1 AND 9007199254740991), 0)) WHERE id=1;
END;
` },
  { version: 34, name: "reminders (plan 87)", sql: `
CREATE TABLE reminders (
  thread_id INTEGER PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
  due_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('always', 'noReply')),
  set_at INTEGER NOT NULL
) WITHOUT ROWID;
` },
  { version: 35, name: "automatic filters (plan 90)", sql: `
ALTER TABLE filters ADD COLUMN auto INTEGER NOT NULL DEFAULT 0 CHECK (auto IN (0, 1));
-- only SimilarFilters ever saved a manual filter with a learned key: those are Terno's (a partial backfill, on purpose)
UPDATE filters SET auto = 1 WHERE source = 'manual' AND learned_key IS NOT NULL;
` },
  { version: 36, name: "durable incoming capture repair", sql: `
CREATE TABLE capture_repair_usage(account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, count INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0);
CREATE TABLE capture_repairs(account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, key TEXT NOT NULL, message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE, locator TEXT NOT NULL, reason TEXT NOT NULL CHECK(reason IN ('mime-parts','mime-depth')), state TEXT NOT NULL CHECK(state IN ('blocked','pending')), revision INTEGER NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY(account_id,key));
CREATE INDEX capture_repair_state ON capture_repairs(account_id,state,key);
CREATE INDEX capture_repair_message ON capture_repairs(message_id,state);
CREATE TRIGGER capture_repair_added AFTER INSERT ON capture_repairs BEGIN
 INSERT INTO capture_repair_usage(account_id,count,bytes) VALUES(NEW.account_id,1,NEW.bytes) ON CONFLICT(account_id) DO UPDATE SET count=count+1,bytes=bytes+NEW.bytes;
END;
CREATE TRIGGER capture_repair_changed AFTER UPDATE ON capture_repairs BEGIN
 UPDATE capture_repair_usage SET bytes=bytes+NEW.bytes-OLD.bytes WHERE account_id=NEW.account_id;
END;
CREATE TRIGGER capture_repair_removed AFTER DELETE ON capture_repairs BEGIN
 UPDATE capture_repair_usage SET count=count-1,bytes=bytes-OLD.bytes WHERE account_id=OLD.account_id;
END;
CREATE TRIGGER capture_repair_location_removed AFTER DELETE ON message_locations BEGIN
 DELETE FROM capture_repairs WHERE message_id=OLD.message_id AND json_extract(locator,'$.mailbox')=OLD.mailbox;
END;
CREATE TRIGGER capture_repair_location_changed AFTER UPDATE ON message_locations WHEN NEW.uid!=OLD.uid OR NEW.uidvalidity!=OLD.uidvalidity BEGIN
 DELETE FROM capture_repairs WHERE message_id=OLD.message_id AND json_extract(locator,'$.mailbox')=OLD.mailbox;
END;
` },

  { version: 37, name: "Gmail tabs out of the Inbox (plan 86)", sql: `
ALTER TABLE messages ADD COLUMN category INTEGER;
ALTER TABLE threads ADD COLUMN tab INTEGER NOT NULL DEFAULT 0;
CREATE INDEX threads_unread_tab ON threads(account_id, tab) WHERE in_inbox = 1 AND unread_count > 0;
CREATE INDEX threads_tab_date ON threads(account_id, tab, last_date DESC, id DESC) WHERE in_inbox = 1 AND tab > 0;
CREATE INDEX threads_tab_id ON threads(account_id, tab, id) WHERE in_inbox = 1 AND tab > 0;
CREATE INDEX threads_waiting_inbox_tab ON threads(waiting_since, account_id, tab) WHERE in_inbox = 1 AND waiting_since IS NOT NULL;
INSERT OR REPLACE INTO settings (key, value_json) SELECT 'tabs_backfill', '{"phase":"messages","after":0}' WHERE EXISTS (SELECT 1 FROM accounts WHERE kind = 'gmail');
` },
  { version: 38, name: "scheduled sends (plan 94)", sql: `
CREATE TABLE scheduled_sends (
  draft_id INTEGER PRIMARY KEY REFERENCES drafts(id) ON DELETE CASCADE,
  send_at INTEGER NOT NULL,
  set_at INTEGER NOT NULL,
  params_json TEXT NOT NULL,
  -- the params' length in UTF-16 units (what the byte budget counts, as IndexedDB does; never a scan of the bodies)
  params_len INTEGER NOT NULL,
  error TEXT,
  retry_at INTEGER
);
` },
  // plan 96: List-Unsubscribe as compact JSON (NULL: none, or stored before; no backfill: the headers aren't kept)
  { version: 39, name: "unsubscribe (plan 96)", sql: "ALTER TABLE messages ADD COLUMN unsubscribe TEXT;" },
  { version: 40, name: "guard category rowid aliases", sql: `
DROP TRIGGER category_immutable_id;
CREATE TRIGGER category_immutable_id BEFORE UPDATE ON categories WHEN new.id != old.id BEGIN
 SELECT RAISE(ABORT, 'Category identity cannot change');
END;
` },
  // each account's unread threads in Archive (1) and Spam (2), kept by the threads' own writes: the sidebar's counts
  // read one row a folder, never the unread threads (50k unread archived ones would be ~12 ms on every refresh).
  // The mail already there is tallied after the open, a slice of threads at a time (folders.ts rebuildFolders;
  // Codex: one pass over 500k unread threads in the migration held the open for half a second)
  { version: 41, name: "unread in Archive and Spam", sql: `
CREATE TABLE view_unread (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  view INTEGER NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (account_id, view)
) WITHOUT ROWID;
CREATE TRIGGER threads_view_unread_ai AFTER INSERT ON threads WHEN ${unreadSlot("NEW")} IS NOT NULL BEGIN
  ${slotUp("NEW")}
END;
CREATE TRIGGER threads_view_unread_ad AFTER DELETE ON threads WHEN ${unreadSlot("OLD")} IS NOT NULL BEGIN
  ${slotDown("OLD")}
END;
CREATE TRIGGER threads_view_unread_au AFTER UPDATE OF account_id, unread_count, in_inbox, in_trash, in_spam ON threads
WHEN OLD.account_id IS NOT NEW.account_id OR ${unreadSlot("OLD")} IS NOT ${unreadSlot("NEW")} BEGIN
  ${slotDown("OLD")}
  ${slotUp("NEW")}
END;
CREATE TABLE view_unread_backfill (after_id INTEGER NOT NULL);
INSERT INTO view_unread_backfill (after_id) SELECT 0 WHERE EXISTS (SELECT 1 FROM threads WHERE unread_count > 0);
` },
  // plan 107 (Codex code review round 8 #1): an IMAP path's generations that are another folder's (JSON array; NULL: none)
  { version: 42, name: "folder generations left out (plan 107)", sql: "ALTER TABLE folders ADD COLUMN except_json TEXT;" },
  // plan 107 (Codex code review round 16 #1): a renamed IMAP folder's mail still cached under its old path, by the
  // generation the rename moved (path + UIDVALIDITY), until the pass that reads it retires the rename
  { version: 43, name: "folder aliases (plan 107)", sql: `
CREATE TABLE folder_aliases (
  account_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  mailbox TEXT NOT NULL,
  uidvalidity INTEGER NOT NULL,
  PRIMARY KEY (account_id, mailbox, uidvalidity, key),
  FOREIGN KEY (account_id, key) REFERENCES folders(account_id, key) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX folder_aliases_key ON folder_aliases(account_id, key);
` },
  // plan 116: forwarding what lands in a category or matches a filter. A rule's state rides on its row (JSON: addresses,
  // revision, since, approval); new mail that may go is marked by the ingest that inserted it; each (message, rule) is
  // one forward, and each (message, address) one claim, so no address gets a message twice
  { version: 44, name: "forwards (plan 116)", sql: `
ALTER TABLE categories ADD COLUMN forward_json TEXT;
ALTER TABLE filters ADD COLUMN forward_json TEXT;
CREATE TABLE forward_eligible (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  arrived_at INTEGER NOT NULL
);
CREATE INDEX forward_eligible_at ON forward_eligible(arrived_at);
CREATE TABLE forwards (
  id INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  rule_kind TEXT NOT NULL CHECK (rule_kind IN ('category', 'filter')),
  rule_id INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  to_json TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('waiting', 'held', 'sending', 'queued', 'cancelled', 'failed')),
  due_at INTEGER NOT NULL,
  files_until INTEGER,
  files_missing INTEGER NOT NULL DEFAULT 0,
  op_ids_json TEXT NOT NULL DEFAULT '[]',
  reason TEXT,
  created_at INTEGER NOT NULL,
  claimed_at INTEGER,
  at INTEGER NOT NULL,
  UNIQUE (message_id, rule_kind, rule_id)
);
CREATE INDEX forwards_due ON forwards(state, due_at);
CREATE INDEX forwards_rule ON forwards(rule_kind, rule_id, claimed_at);
CREATE INDEX forwards_at ON forwards(state, at);
CREATE TABLE forward_recipients (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  forward_id INTEGER NOT NULL REFERENCES forwards(id) ON DELETE CASCADE,
  PRIMARY KEY (message_id, address)
) WITHOUT ROWID;
CREATE INDEX forward_recipients_forward ON forward_recipients(forward_id);
` },

  { version: 45, name: "exact incoming body parts", sql: `
ALTER TABLE message_bodies ADD COLUMN capture_id TEXT;
ALTER TABLE message_bodies ADD COLUMN body_preview TEXT;
ALTER TABLE message_bodies ADD COLUMN body_revision INTEGER NOT NULL DEFAULT 0;
CREATE TABLE body_heads(message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, capture_id TEXT NOT NULL UNIQUE REFERENCES body_captures(id));
CREATE TABLE body_captures(id TEXT PRIMARY KEY, account_id INTEGER NOT NULL, text_parts INTEGER, html_parts INTEGER, token_parts INTEGER NOT NULL, ready INTEGER NOT NULL DEFAULT 0, owned INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
CREATE INDEX body_capture_account ON body_captures(account_id,id);
CREATE INDEX body_capture_garbage ON body_captures(owned,id);
CREATE TRIGGER body_head_added AFTER INSERT ON body_heads BEGIN UPDATE body_captures SET owned=1 WHERE id=new.capture_id; END;
CREATE TRIGGER body_head_changed AFTER UPDATE OF capture_id ON body_heads WHEN old.capture_id!=new.capture_id BEGIN UPDATE body_captures SET owned=0 WHERE id=old.capture_id; UPDATE body_captures SET owned=1 WHERE id=new.capture_id; END;
CREATE TRIGGER body_head_removed AFTER DELETE ON body_heads BEGIN UPDATE body_captures SET owned=0 WHERE id=old.capture_id; END;
CREATE TABLE body_parts(capture_id TEXT NOT NULL, field INTEGER NOT NULL CHECK(field BETWEEN 0 AND 2), ordinal INTEGER NOT NULL, value BLOB NOT NULL CHECK(length(value)<=65536), PRIMARY KEY(capture_id,field,ordinal)) WITHOUT ROWID;
CREATE TRIGGER body_revision_changed AFTER UPDATE OF body_text,body_html,capture_id ON message_bodies BEGIN
 UPDATE message_bodies SET body_revision=old.body_revision+1 WHERE message_id=new.message_id;
END;
INSERT INTO settings(key,value_json) VALUES('body_parts_upgrade',CASE WHEN EXISTS(SELECT 1 FROM message_bodies LIMIT 1) THEN '{"pending":true,"after":0}' ELSE '{"pending":false,"after":0}' END);
PRAGMA application_id=1413631824;
` },

  { version: 46, name: "body transaction authority", sql: `
CREATE TABLE body_protocol(id INTEGER PRIMARY KEY CHECK(id=1),epoch TEXT NOT NULL);
INSERT INTO body_protocol VALUES(1,'0');
CREATE TRIGGER body_fact_body_heads_insert AFTER INSERT ON body_heads BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_body_heads_update AFTER UPDATE ON body_heads BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_body_heads_delete AFTER DELETE ON body_heads BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_filters_insert AFTER INSERT ON filters BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_filters_update AFTER UPDATE ON filters BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_filters_delete AFTER DELETE ON filters BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_accounts_insert AFTER INSERT ON accounts BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_accounts_update AFTER UPDATE ON accounts BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_accounts_delete AFTER DELETE ON accounts BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_secrets_insert AFTER INSERT ON secrets BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_secrets_update AFTER UPDATE ON secrets BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_secrets_delete AFTER DELETE ON secrets BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_message_locations_insert AFTER INSERT ON message_locations BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_message_locations_update AFTER UPDATE ON message_locations BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_message_locations_delete AFTER DELETE ON message_locations BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_imap_identity_holds_insert AFTER INSERT ON imap_identity_holds BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_imap_identity_holds_update AFTER UPDATE ON imap_identity_holds BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_imap_identity_holds_delete AFTER DELETE ON imap_identity_holds BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
` },
  // plan 127: unsettled folder moves, which membership reads: one probe however many other ops wait
  { version: 47, name: "pending folder moves", sql: "CREATE INDEX ops_folder_moves ON ops(seq) WHERE kind IN ('moveToFolder', 'leaveFolder') AND state IN ('queued', 'running');" },
  // plan 131 revision 5: new mail the AI features want, marked by the ingest that inserted it; plan 132: summaries.
  // Two empty tables: nothing to do at 50k threads
  { version: 48, name: "ai new mail and summaries (plans 131, 132)", sql: `
CREATE TABLE ai_new_mail (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  arrived_at INTEGER NOT NULL,
  wants_summary INTEGER NOT NULL DEFAULT 0,
  wants_category INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE INDEX ai_new_mail_thread ON ai_new_mail(thread_id);
CREATE INDEX ai_new_mail_at ON ai_new_mail(arrived_at);
CREATE INDEX ai_new_mail_summary ON ai_new_mail(arrived_at, message_id) WHERE wants_summary = 1;
CREATE INDEX ai_new_mail_category ON ai_new_mail(arrived_at, message_id) WHERE wants_category = 1;
CREATE TABLE ai_summaries (
  thread_id INTEGER PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('pending','ready','failed')),
  through_message_id INTEGER NOT NULL,
  source_stamp TEXT,
  content_hash TEXT,
  prompt_version INTEGER,
  language TEXT,
  model TEXT,
  provider TEXT,
  endpoint TEXT,
  body_json TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error_kind TEXT,
  created_at INTEGER NOT NULL,
  generated_at INTEGER,
  failed_at INTEGER
) WITHOUT ROWID;
CREATE INDEX ai_summaries_pending ON ai_summaries(created_at, thread_id) WHERE state = 'pending';
` },
  // plan 134: a category's newest placements by the user, read in a few rows however many examples it holds
  { version: 49, name: "category evidence (plan 134)", sql: "CREATE INDEX cls_examples_evidence ON cls_examples(category_id, at) WHERE label > 0 AND source IN ('user', 'suggestion', 'bulk');" },
  // plan 133: how someone writes, kept per scope and language, and what the model wrote until it's sent and after. Empty: the backend fills them in slices.
  { version: 50, name: "writing profiles and generations (plan 133)", sql: `
CREATE TABLE writing_profiles (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('you', 'account', 'domain', 'person')),
  scope_key TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT '',
  account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  habits_json TEXT NOT NULL,
  phrases_json TEXT NOT NULL,
  judgment_json TEXT,
  samples INTEGER NOT NULL,
  new_since INTEGER NOT NULL DEFAULT 0,
  sample_hash TEXT,
  edited INTEGER NOT NULL DEFAULT 0,
  model TEXT,
  provider TEXT,
  prompt_version INTEGER,
  updated_at INTEGER NOT NULL,
  UNIQUE (scope_key, language)
);
CREATE INDEX writing_profiles_account ON writing_profiles(account_id);
CREATE TABLE writing_generations (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  draft_id INTEGER REFERENCES drafts(id) ON DELETE CASCADE,
  draft_generation TEXT,
  message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE,
  op_id TEXT,
  address TEXT NOT NULL,
  generated TEXT NOT NULL,
  final TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX writing_generations_draft ON writing_generations(draft_id);
CREATE INDEX writing_generations_message ON writing_generations(message_id);
CREATE INDEX writing_generations_account ON writing_generations(account_id, at);
CREATE INDEX messages_sent_date ON messages(account_id, date DESC, id DESC) WHERE is_sent = 1 AND is_draft = 0;
` },
  { version: 51, name: "ask your mail (plan 141)", sql: `
CREATE TABLE ai_conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX ai_conversations_recent ON ai_conversations(updated_at DESC, id DESC);
CREATE TABLE ai_turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('question','command')),
  question TEXT NOT NULL,
  answer TEXT,
  status TEXT NOT NULL,
  sources_json TEXT NOT NULL,
  queries_json TEXT NOT NULL,
  checks_json TEXT,
  account_ids_json TEXT NOT NULL,
  model TEXT,
  provider TEXT,
  prompt_version INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX ai_turns_conversation ON ai_turns(conversation_id, id);
` },
  { version: 52, name: "follow-ups (plan 142)", sql: `
CREATE TABLE ai_sent_mail (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  sent_at INTEGER NOT NULL,
  queued_at INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('live','scan'))
) WITHOUT ROWID;
CREATE INDEX ai_sent_mail_order ON ai_sent_mail(sent_at, message_id);
CREATE TABLE followups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL,
  rfc_message_id TEXT,
  item INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('promise','awaiting')),
  text TEXT NOT NULL,
  quote TEXT,
  person_name TEXT,
  person_email TEXT,
  sent_at INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  dated INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL CHECK (state IN ('open','due','done','dismissed')),
  inbox_state TEXT NOT NULL DEFAULT 'none' CHECK (inbox_state IN ('none','onTop','seen')),
  closed_reason TEXT,
  closed_at INTEGER,
  notified_at INTEGER,
  from_scan INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  model TEXT,
  provider TEXT,
  prompt_version INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (message_id, item)
);
CREATE INDEX followups_active ON followups(due_at, id) WHERE state IN ('open','due');
CREATE INDEX followups_thread ON followups(thread_id, state);
CREATE INDEX followups_top ON followups(thread_id) WHERE inbox_state = 'onTop';
` },
  { version: 53, name: "prepared replies (plan 144)", sql: `
CREATE TABLE ai_prepared_replies (
  thread_id INTEGER PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
  row_id TEXT NOT NULL,
  source_stamp TEXT NOT NULL,
  generation_key TEXT NOT NULL,
  answering_message_id INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('skipped','failed','ready','dismissed','used')),
  body TEXT,
  used_json TEXT,
  checks_json TEXT,
  to_json TEXT NOT NULL DEFAULT '[]',
  cc_json TEXT NOT NULL DEFAULT '[]',
  model TEXT,
  provider TEXT,
  prompt_version INTEGER,
  generated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
` },
  { version: 54, name: "the daily digest (plan 145)", sql: `
CREATE TABLE ai_digests (
  day TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('pending','ready','failed')),
  body_json TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error_kind TEXT,
  watermark_at INTEGER NOT NULL DEFAULT 0,
  watermark_id INTEGER NOT NULL DEFAULT 0,
  model TEXT,
  provider TEXT,
  prompt_version INTEGER,
  generated_at INTEGER
) WITHOUT ROWID;
` },
  { version: 55, name: "pinned conversations (plan 179)", sql: `
CREATE TABLE pins (
  thread_id INTEGER PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
  pinned_at INTEGER NOT NULL
) WITHOUT ROWID;
` },
  // plan 204: received mail the dated reader hasn't read (its own marker, revision 1), and the items it found.
  // Two empty tables: nothing to do at 50k threads
  { version: 56, name: "dated items (plan 204)", sql: `
CREATE TABLE ai_dated_mail (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  arrived_at INTEGER NOT NULL,
  queued_at INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('live','scan'))
) WITHOUT ROWID;
CREATE INDEX ai_dated_mail_order ON ai_dated_mail(arrived_at, message_id);
CREATE TABLE dated_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL,
  item INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pay','renew','expire','respond','alert','event','delivery')),
  text TEXT NOT NULL,
  quote TEXT NOT NULL,
  sender_key TEXT NOT NULL,
  due_day TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  timed INTEGER NOT NULL DEFAULT 0,
  dated INTEGER NOT NULL DEFAULT 1,
  act_at INTEGER NOT NULL,
  deferred_until INTEGER,
  arrived_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open','done','dismissed','settled')),
  closed_reason TEXT,
  closed_at INTEGER,
  from_scan INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  model TEXT,
  provider TEXT,
  prompt_version INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (message_id, item)
);
CREATE INDEX dated_open ON dated_items(act_at, id) WHERE state = 'open';
CREATE INDEX dated_thread ON dated_items(thread_id, state);
CREATE INDEX dated_sender ON dated_items(sender_key) WHERE state = 'open';
` },
  // plan 204 (after the third panel round, revision 9): the kinds' CHECK admits `ask`, so the table is rebuilt: its ids
  // (and AUTOINCREMENT's high mark, so a pruned id is never reused by an Undo's journal), revisions and indexes kept.
  // Bounded: 1,000 open and 90 days closed
  { version: 57, name: "dated items: an ask (plan 204)", sql: `
CREATE TABLE dated_items_v57 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL,
  item INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pay','renew','expire','respond','alert','event','delivery','ask')),
  text TEXT NOT NULL,
  quote TEXT NOT NULL,
  sender_key TEXT NOT NULL,
  due_day TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  timed INTEGER NOT NULL DEFAULT 0,
  dated INTEGER NOT NULL DEFAULT 1,
  act_at INTEGER NOT NULL,
  deferred_until INTEGER,
  arrived_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open','done','dismissed','settled')),
  closed_reason TEXT,
  closed_at INTEGER,
  from_scan INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  model TEXT,
  provider TEXT,
  prompt_version INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (message_id, item)
);
INSERT INTO dated_items_v57 (id, thread_id, message_id, item, kind, text, quote, sender_key, due_day, due_at, timed, dated, act_at, deferred_until, arrived_at, state, closed_reason, closed_at, from_scan, revision, model, provider, prompt_version, created_at)
  SELECT id, thread_id, message_id, item, kind, text, quote, sender_key, due_day, due_at, timed, dated, act_at, deferred_until, arrived_at, state, closed_reason, closed_at, from_scan, revision, model, provider, prompt_version, created_at FROM dated_items;
INSERT INTO sqlite_sequence (name, seq) SELECT 'dated_items_v57', seq FROM sqlite_sequence WHERE name = 'dated_items' AND NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'dated_items_v57');
UPDATE sqlite_sequence SET seq = max(seq, (SELECT coalesce(max(seq), 0) FROM sqlite_sequence WHERE name = 'dated_items')) WHERE name = 'dated_items_v57';
DROP TABLE dated_items;
ALTER TABLE dated_items_v57 RENAME TO dated_items;
CREATE INDEX dated_open ON dated_items(act_at, id) WHERE state = 'open';
CREATE INDEX dated_thread ON dated_items(thread_id, state);
CREATE INDEX dated_sender ON dated_items(sender_key) WHERE state = 'open';
` },
  // plan 204 (the fifth panel round): a promise's own Later, hidden until then with its day kept. Shape only: nullable, no
  // backfill (a promise put off before this keeps the day Later gave it)
  { version: 58, name: "follow-ups: a promise's Later (plan 204)", sql: `
ALTER TABLE followups ADD COLUMN deferred_until INTEGER;
` },
  // plan 210: What matters' history, newest closing first, in pages: an index by closing time on each closed set. Shape
  // only (two partial indexes over tables bounded by their keep)
  { version: 59, name: "closed items and promises by closing time (plan 210)", sql: `
CREATE INDEX dated_closed ON dated_items(closed_at DESC, id DESC) WHERE state <> 'open';
CREATE INDEX dated_closed_thread ON dated_items(thread_id, closed_at DESC, id DESC) WHERE state <> 'open';
CREATE INDEX followups_closed ON followups(closed_at DESC, id DESC) WHERE kind = 'promise' AND state IN ('done','dismissed');
CREATE INDEX followups_closed_thread ON followups(thread_id, closed_at DESC, id DESC) WHERE kind = 'promise' AND state IN ('done','dismissed');
` },
  // plan 210 (iteration 2): a message the dated reader read and found nothing asked of the reader in, which Needs you reads
  // (the reader's marks go once it's read), found by its thread. Shape only: an empty table, bounded by the waiting window
  { version: 60, name: "dated reader: nothing asked (plan 210)", sql: `
CREATE TABLE dated_nothing_asked (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  arrived_at INTEGER NOT NULL,
  prompt_version INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX dated_nothing_asked_thread ON dated_nothing_asked(thread_id);
` },
  // plan 210 (iteration 2): What matters' rows are items. A duplicate's canonical (`same_as`, an item's key), a related
  // detail's item (`detail_of`), shown early (`early`), a broken promise's first day (`broken_due_at`), a promise's stated
  // time (`timed`). Shape only: nullable or a constant default (no rewrite), and two partial indexes over bounded tables
  // that hold nothing yet. v59's per-thread closing indexes go: the history is a line per closed item, never a thread's
  // newest closing
  { version: 61, name: "What matters' items: duplicates, details, early, a broken promise's day, a promise's time (plan 210)", sql: `
ALTER TABLE dated_items ADD COLUMN early INTEGER NOT NULL DEFAULT 0;
ALTER TABLE dated_items ADD COLUMN same_as TEXT;
ALTER TABLE dated_items ADD COLUMN detail_of INTEGER;
ALTER TABLE followups ADD COLUMN same_as TEXT;
ALTER TABLE followups ADD COLUMN broken_due_at INTEGER;
ALTER TABLE followups ADD COLUMN timed INTEGER NOT NULL DEFAULT 0;
CREATE INDEX dated_same ON dated_items(same_as) WHERE same_as IS NOT NULL;
CREATE INDEX followups_same ON followups(same_as) WHERE same_as IS NOT NULL;
DROP INDEX dated_closed_thread;
DROP INDEX followups_closed_thread;
` },
  // plan 210 (iteration 3): a promise's request (`answers`, a dated item's id, which its reply's checked verdict links), and
  // a sent mark from Terno's own confirmed send (`confirmed`: a reply whose verdict may settle a request without Gmail's
  // SENT label). Shape only: a nullable column, a constant default, and a partial index that holds nothing yet
  { version: 62, name: "What matters: a promise answers a request (plan 210)", sql: `
ALTER TABLE followups ADD COLUMN answers INTEGER;
ALTER TABLE ai_sent_mail ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 0;
CREATE INDEX followups_answers ON followups(answers) WHERE answers IS NOT NULL;
` },
  // plan 210 (iteration 3, revision 11): an item that lapses unless renewed (auto-renew off, "renew before", a domain that
  // expires), a fact checked as it's read, takes an expiry's lead whatever its kind. Shape only: a constant default, no
  // rewrite; rows stored before it read as not lapsing (no backfill). (v62 is the promise's link to its request.)
  { version: 63, name: "What matters: an item that lapses unless renewed (plan 210, iteration 3)", sql: `
ALTER TABLE dated_items ADD COLUMN lapses INTEGER NOT NULL DEFAULT 0;
` },
  // plan 210 (iteration 3, Codex code review): Terno's own send, confirmed, kept on the message (the sent mark that said so
  // is consumed when the reply is read), so a request read later still gets that reply's verdict. Shape only: a constant
  // default, no rewrite; mail sent before it reads as not confirmed here (no backfill: Gmail's SENT label still says so)
  { version: 64, name: "What matters: a confirmed send stays yours for certain (plan 210, iteration 3)", sql: `
ALTER TABLE messages ADD COLUMN sent_confirmed INTEGER NOT NULL DEFAULT 0;
` },
  // plan 210 (iteration 4, revision 7): what mail settled an item, and its date, which its history line says ("Paid Mon")
  // while the history keeps its order by the closing. Shape only: nullable columns, no default to write, no backfill (an
  // item settled before it says the day it closed, as it did)
  { version: 65, name: "What matters: the mail that settled an item, and its date (plan 210, iteration 4)", sql: `
ALTER TABLE dated_items ADD COLUMN settled_by INTEGER;
ALTER TABLE dated_items ADD COLUMN settled_at INTEGER;
ALTER TABLE followups ADD COLUMN settled_by INTEGER;
ALTER TABLE followups ADD COLUMN settled_at INTEGER;
` },
  // plan 210 (iteration 4, the Codex review's revision 4): a promise that only holds a request ("I'll check my calendar and get
  // back to you") is stored with it (`holds`, the dated item's id, which its reply's checked verdict names), and is no row of
  // its own. Shape only: a nullable column, no rewrite, no index (it's read with the open promises); rows stored before it
  // hold nothing (no backfill: their verdict wasn't kept). v65 is the feed's placement
  { version: 66, name: "What matters: a promise that holds a request (plan 210, iteration 4)", sql: `
ALTER TABLE followups ADD COLUMN holds INTEGER;
` },
  // plan 210 (iteration 4, revisions 10 and 11): the day a request was asked before (`before_day`, on an item and on a
  // promise its person moved), the event an ask confirms (`confirms`, its id), and the mail's own clock in another zone
  // (`wall`, JSON: day, time, IANA zone, place). Shape only: nullable columns, no rewrite; rows stored before it have none
  // (nothing guessed for them). v65, v66, v68 to v70 are iteration 4's other parts
  { version: 67, name: "What matters: before a day, a confirmation's event, the mail's own clock (plan 210, iteration 4)", sql: `
ALTER TABLE dated_items ADD COLUMN before_day TEXT;
ALTER TABLE dated_items ADD COLUMN confirms INTEGER;
ALTER TABLE dated_items ADD COLUMN wall TEXT;
ALTER TABLE followups ADD COLUMN before_day TEXT;
` },
  // plan 210 (iteration 4, Change…): an item whose day and time the user changed (`changed_at`, null: the mail's schedule),
  // its schedule before that change (`changed_from`, the one change event an item keeps, for Earlier's "Changed" line), and a
  // later mail's move kept for the user rather than applied (`proposal`), on a dated item and a promise alike. Shape only:
  // nullable columns, no rewrite, no index (both tables are bounded and read whole). v65 to v67 are iteration 4's other parts
  { version: 68, name: "What matters: Change… (plan 210, iteration 4)", sql: `
ALTER TABLE dated_items ADD COLUMN changed_at INTEGER;
ALTER TABLE dated_items ADD COLUMN changed_from TEXT;
ALTER TABLE dated_items ADD COLUMN proposal TEXT;
ALTER TABLE followups ADD COLUMN changed_at INTEGER;
ALTER TABLE followups ADD COLUMN changed_from TEXT;
ALTER TABLE followups ADD COLUMN proposal TEXT;
` },
  // plan 210 (iteration 4, revision 2): senders and kinds the reader muted in What matters, read before any reading and in
  // the reader's commit. Shape only: an empty table, bounded at 200 by the store
  { version: 69, name: "What matters: muted senders and kinds (plan 210, iteration 4)", sql: `
CREATE TABLE dated_mutes (
  target TEXT NOT NULL CHECK (target IN ('sender', 'kind')),
  key TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (target, key)
) WITHOUT ROWID;
` },
  // plan 210 (iteration 4, Hand to…): a forward's hand-off of What matters' items, kept with its draft (copied onto its send
  // op's target when queued, which needs no column), and whom a confirmed forward handed an item to. Shape only: nullable
  // columns, no rewrite, no index (a draft's is read with its row, an item's with its row). v65 to v69 are iteration 4's others
  { version: 70, name: "What matters: Hand to… (plan 210, iteration 4)", sql: `
ALTER TABLE drafts ADD COLUMN handoff_json TEXT;
ALTER TABLE dated_items ADD COLUMN handed_to TEXT;
ALTER TABLE followups ADD COLUMN handed_to TEXT;
` },
  // plan 210 (iteration 5, revision 4): the part of its day a request or a promise is for ("Friday morning", "tonight"),
  // stored rather than written into its words as a clock; over at that part's end. Shape only: nullable columns, no rewrite,
  // no index (both tables are bounded and read whole); rows stored before it are for the whole day (no backfill). v72 and
  // v73 are iteration 5's other parts
  { version: 71, name: "What matters: a part of the day (plan 210, iteration 5)", sql: `
ALTER TABLE dated_items ADD COLUMN part_of_day TEXT;
ALTER TABLE followups ADD COLUMN part_of_day TEXT;
` },
  // plan 210 (iteration 5, revision 2): one kind muted from one sender ("deliveries from Parcelo"), Remove's narrow offer,
  // beside v69's table (its CHECK and key untouched). Keyed by sender first: the reader's commit reads a sender's pairs.
  // Shape only: an empty table, bounded at 200 by the store. v71 and v73 are iteration 5's others
  { version: 72, name: "What matters: a kind muted from one sender (plan 210, iteration 5)", sql: `
CREATE TABLE dated_mute_pairs (
  sender_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (sender_key, kind)
) WITHOUT ROWID;
` },
  // plan 210 (iteration 5, revision 3): when a received message's one second look was claimed, kept on its mark so a failure,
  // a retry or a restart never asks it again. Shape only: a nullable column on a small table, no rewrite, no index
  { version: 73, name: "What matters: the second look's claim (plan 210, iteration 5)", sql: `
ALTER TABLE ai_dated_mail ADD COLUMN looked_at INTEGER;
` },
  // plan 215: Done ("no reply needed") and Later on What matters' "Waiting on you" rows, a record per message (its thread is
  // the message's, through merges; it goes with its message). The facts read Done; What matters reads Later by its moment;
  // Earlier reads Done by its own. Shape only: an empty table and two partial indexes
  { version: 74, name: "What matters: Done and Later on a conversation waiting on you (plan 215)", sql: `
CREATE TABLE waiting_acts (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('done', 'later')),
  until INTEGER,
  at INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  who TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  wrote INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX waiting_acts_done ON waiting_acts(at, message_id) WHERE state = 'done';
CREATE INDEX waiting_acts_later ON waiting_acts(until, message_id) WHERE state = 'later';
` },
  // plan 216: Remove on a "Waiting on you" row (off What matters only). A CHECK can't be altered: the table is rebuilt, which
  // holds one row per act the user made (never the mailbox's size), its indexes recreated, and the removed records' own
  // partial index (the count's read). Shape only
  { version: 75, name: "What matters: Remove on a conversation waiting on you (plan 216)", sql: `
CREATE TABLE waiting_acts_v75 (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('done', 'later', 'removed')),
  until INTEGER,
  at INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  who TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  wrote INTEGER NOT NULL DEFAULT 0
);
INSERT INTO waiting_acts_v75 (message_id, state, until, at, rev, who, subject, wrote) SELECT message_id, state, until, at, rev, who, subject, wrote FROM waiting_acts;
DROP TABLE waiting_acts;
ALTER TABLE waiting_acts_v75 RENAME TO waiting_acts;
CREATE INDEX waiting_acts_done ON waiting_acts(at, message_id) WHERE state = 'done';
CREATE INDEX waiting_acts_later ON waiting_acts(until, message_id) WHERE state = 'later';
CREATE INDEX waiting_acts_removed ON waiting_acts(message_id) WHERE state = 'removed';
` },
  // plan 240: the senders the user said to always show in What matters, at most SHOWN_SENDERS_MAX (by hand, one at a time).
  // A new table: shape only
  { version: 76, name: "What matters: senders always shown (plan 240)", sql: `
CREATE TABLE shown_senders (
  key TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
) WITHOUT ROWID;
` },
  // plan 249: What matters in the user's words: which semantic rules apply to a row (`preference_verdicts`, keyed by the row
  // and its revision), what a show rule brought (`wanted_items`, apart from `dated_items`, which the dated reader reads as
  // evidence: the Codex review's revision 1) and the messages admitted for the second reader (`wanted_marks`). New tables:
  // shape only
  { version: 77, name: "What matters: in your words (plan 249)", sql: `
CREATE TABLE preference_verdicts (
  target TEXT PRIMARY KEY,
  basis TEXT NOT NULL,
  rules TEXT NOT NULL DEFAULT '[]',
  failed INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX preference_verdicts_at ON preference_verdicts(at);
CREATE TABLE wanted_items (
  id INTEGER PRIMARY KEY,
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  quote TEXT NOT NULL,
  sender_key TEXT NOT NULL,
  due_day TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  timed INTEGER NOT NULL DEFAULT 0,
  dated INTEGER NOT NULL DEFAULT 1,
  act_at INTEGER NOT NULL,
  deferred_until INTEGER,
  arrived_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open', 'done', 'dismissed')),
  closed_reason TEXT,
  closed_at INTEGER,
  rules TEXT NOT NULL,
  orphaned_at INTEGER,
  from_look INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  model TEXT,
  provider TEXT,
  prompt_version INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX wanted_open ON wanted_items(act_at, id) WHERE state = 'open';
CREATE INDEX wanted_thread ON wanted_items(thread_id, state);
CREATE INDEX wanted_message ON wanted_items(message_id);
CREATE TABLE wanted_marks (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  arrived_at INTEGER NOT NULL,
  queued_at INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('live', 'look'))
);
CREATE INDEX wanted_marks_order ON wanted_marks(source, arrived_at);
` },
  // plan 256: an Inbox conversation none of whose Inbox mail is someone else's takes no Gmail tab, so none is offered.
  // The column is shape only: the tabs backfill's threads phase writes it in its own slices (0 until then: offered, as
  // before). A pass already in its threads phase starts again (a messages phase's threads phase starts at the beginning)
  { version: 78, name: "Gmail tabs: only your own mail (plan 256)", rewrites: "the tabs backfill's own progress row: a pass already in its threads phase starts again from the first thread, so the threads it passed get the new column too (no mail, no user data)", sql: `
ALTER TABLE threads ADD COLUMN only_yours INTEGER NOT NULL DEFAULT 0;
INSERT INTO settings (key, value_json) SELECT 'tabs_backfill', '{"phase":"threads","after":0}' WHERE EXISTS (SELECT 1 FROM accounts WHERE kind = 'gmail')
  ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json WHERE json_extract(settings.value_json, '$.phase') = 'threads';
` },
  // plan 261: a message's verification code, found in its whole text when the text arrives (not in the 200-character
  // snippet), and its thread's, the newest message's. Shape only: mail from before has none (a code shows for two hours).
  { version: 79, name: "Verification codes stored with the mail (plan 261)", sql: `
ALTER TABLE messages ADD COLUMN code TEXT;
ALTER TABLE threads ADD COLUMN code TEXT;
` },
  // plan 267: every message Terno can't read safely becomes a repair. A CHECK can't be altered: the table is rebuilt once
  // without the reason's list (the store checks reasons; a new one is a code change, never a migration; the state's list
  // stays, it decides what's retried and read), with a `detail` for the list (JSON: what's known of the message). Its triggers and the two on message_locations that name it
  // are dropped first and made again after the rename; the usage triggers come after the copy, so nothing counts twice.
  { version: 80, name: "Message repairs take any reason, and say which message (plan 267)", rewrites: "the DROP TABLE of capture_repairs after every row is copied unchanged into its rebuilt table (the reason's CHECK can't be altered in place): at most 1,000 small rows per account, its usage counts untouched", sql: `
DROP TRIGGER capture_repair_location_removed;
DROP TRIGGER capture_repair_location_changed;
CREATE TABLE capture_repairs_v80(account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, key TEXT NOT NULL, message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE, locator TEXT NOT NULL, reason TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('blocked','pending')), revision INTEGER NOT NULL, bytes INTEGER NOT NULL, detail TEXT, PRIMARY KEY(account_id,key));
INSERT INTO capture_repairs_v80(account_id,key,message_id,locator,reason,state,revision,bytes) SELECT account_id,key,message_id,locator,reason,state,revision,bytes FROM capture_repairs;
DROP TABLE capture_repairs;
ALTER TABLE capture_repairs_v80 RENAME TO capture_repairs;
CREATE INDEX capture_repair_state ON capture_repairs(account_id,state,key);
CREATE INDEX capture_repair_message ON capture_repairs(message_id,state);
CREATE TRIGGER capture_repair_added AFTER INSERT ON capture_repairs BEGIN
 INSERT INTO capture_repair_usage(account_id,count,bytes) VALUES(NEW.account_id,1,NEW.bytes) ON CONFLICT(account_id) DO UPDATE SET count=count+1,bytes=bytes+NEW.bytes;
END;
CREATE TRIGGER capture_repair_changed AFTER UPDATE ON capture_repairs BEGIN
 UPDATE capture_repair_usage SET bytes=bytes+NEW.bytes-OLD.bytes WHERE account_id=NEW.account_id;
END;
CREATE TRIGGER capture_repair_removed AFTER DELETE ON capture_repairs BEGIN
 UPDATE capture_repair_usage SET count=count-1,bytes=bytes-OLD.bytes WHERE account_id=OLD.account_id;
END;
CREATE TRIGGER capture_repair_location_removed AFTER DELETE ON message_locations BEGIN
 DELETE FROM capture_repairs WHERE message_id=OLD.message_id AND json_extract(locator,'$.mailbox')=OLD.mailbox;
END;
CREATE TRIGGER capture_repair_location_changed AFTER UPDATE ON message_locations WHEN NEW.uid!=OLD.uid OR NEW.uidvalidity!=OLD.uidvalidity BEGIN
 DELETE FROM capture_repairs WHERE message_id=OLD.message_id AND json_extract(locator,'$.mailbox')=OLD.mailbox;
END;
` },
  // plan 259: Outlook is a third kind. The kind and the owner's provider are descriptive values the app checks (plan
  // 267's rule), so their CHECK lists go rather than grow: a later provider is a code change, never a migration
  { version: 81, name: "Accounts and the owner take any provider (plan 259)", rebuildsReferenced: ["accounts", "owner"], rewrites: "the DROP TABLE of accounts and owner after every row is copied unchanged into their rebuilt tables (a CHECK list can't be dropped in place): a handful of rows. Foreign keys are off for the step, so nothing referencing an account is touched, and are checked before it commits", sql: `
CREATE TABLE accounts_v81 (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'indigo',
  provider_config TEXT NOT NULL DEFAULT '{}',
  secret_ref TEXT,
  sync_state TEXT NOT NULL DEFAULT '{}',
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
INSERT INTO accounts_v81 (id, kind, email, display_name, color, provider_config, secret_ref, sync_state, position, created_at)
  SELECT id, kind, email, display_name, color, provider_config, secret_ref, sync_state, position, created_at FROM accounts;
DROP TABLE accounts;
ALTER TABLE accounts_v81 RENAME TO accounts;
CREATE TRIGGER body_fact_accounts_insert AFTER INSERT ON accounts BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_accounts_update AFTER UPDATE ON accounts BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TRIGGER body_fact_accounts_delete AFTER DELETE ON accounts BEGIN UPDATE body_protocol SET epoch=lower(hex(randomblob(16))) WHERE id=1; END;
CREATE TABLE owner_v81 (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL,
  verified_by TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  verified_at INTEGER,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  cloud_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO owner_v81 (id, user_id, email, display_name, provider, verified_by, evidence_json, verified_at, account_id, cloud_json, created_at, updated_at)
  SELECT id, user_id, email, display_name, provider, verified_by, evidence_json, verified_at, account_id, cloud_json, created_at, updated_at FROM owner;
DROP TABLE owner;
ALTER TABLE owner_v81 RENAME TO owner;
` },
  // plan 259 (stage 0b): where an Outlook message is. Graph keeps a message in exactly one folder and names it by an
  // immutable id, so this is a folder per message (the primary key is the rule: a move is one write), never IMAP's
  // locations (mailbox, UIDVALIDITY, UID) with made-up numbers. Only a user folder has a row (a role folder is the
  // message's flags); the index is a folder's messages in id order (membership, counts, export). Shape only.
  { version: 82, name: "Outlook: a message's folder (plan 259)", sql: `
CREATE TABLE message_folders (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL,
  folder TEXT NOT NULL
);
CREATE INDEX message_folders_folder ON message_folders(account_id, folder, message_id);
` },
  // plan 278: your word on who is a person (by hand, one sender at a time, at most PERSON_RULES_MAX), and the version of the
  // rules a mailbox's facts were computed with: one that has threads was computed with plan 17's (1), and its facts' backfill
  // checks them again once, in slices (an empty one starts with the current rules: the key absent). A new table and a new key
  { version: 83, name: "Who is a person: your word on a sender (plan 278)", sql: `
CREATE TABLE person_rules (
  key TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  person INTEGER NOT NULL CHECK (person IN (0, 1)),
  created_at INTEGER NOT NULL
) WITHOUT ROWID;
INSERT INTO settings (key, value_json) SELECT 'facts_rules', '1' WHERE EXISTS (SELECT 1 FROM threads);
` },
  // plan 282: Put away. A conversation something other than the user took out of the Inbox, recorded in the command that
  // did it (one row per conversation, the newest wins; a week's worth, pruned as new ones come): who (`by`) and what it
  // did (`effect`: archived, deleted, moved, filed in `category_id`), descriptive with no CHECK (plan 267), so a read can
  // see the effect still holds; whether it needs a look; and the snapshot its sentence needs (validated by the app). The order
  // index is the view's (Needs a look first, newest first). And the senders the user keeps out of a category's automatic
  // filing ("Don't file … automatically"). Shape only.
  { version: 84, name: "Put away: placements and kept senders (plan 282)", sql: `
CREATE TABLE placements (
  thread_id INTEGER PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  by TEXT NOT NULL,
  effect TEXT NOT NULL,
  category_id INTEGER,
  needs_look INTEGER NOT NULL DEFAULT 0 CHECK (needs_look IN (0, 1)),
  detail_json TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX placements_order ON placements(needs_look DESC, at DESC, thread_id DESC);
CREATE INDEX placements_at ON placements(at);
CREATE TABLE cls_kept_senders (
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (category_id, sender)
) WITHOUT ROWID;
` },
  // plan 280: their promises to you are a third follow-up kind. `kind` is a descriptive value the app checks (plan 268:
  // a CHECK list goes when its column next needs a value), so the table is rebuilt once without it, every column of today's
  // copied as it is, ids and AUTOINCREMENT's high mark kept (v57's way: a pruned id is never reused by an Undo's journal),
  // and every index made again by name. `state` and `inbox_state` keep theirs (behaviour). Nothing references `followups`,
  // so foreign keys stay on. New: `firm`, `due_day`, `person_key`, `arrived_hint`, `moved_at` and `moved_by` (theirs only; the last move's date and mail), the debtor's open
  // promises' index, and `ai_owed_mail`, the follow-ups reader's own marker of received mail (revision 1), in
  // `ai_sent_mail`'s shape with no CHECK on its source (plan 267)
  { version: 85, name: "Their promises to you (plan 280)", rewrites: "the DROP TABLE of followups after every row is copied unchanged into its rebuilt table (the kind's CHECK can't be dropped in place): at most 1,000 active rows and 90 days of closed ones", sql: `
CREATE TABLE followups_v85 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL,
  rfc_message_id TEXT,
  item INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  quote TEXT,
  person_name TEXT,
  person_email TEXT,
  sent_at INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  dated INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL CHECK (state IN ('open','due','done','dismissed')),
  inbox_state TEXT NOT NULL DEFAULT 'none' CHECK (inbox_state IN ('none','onTop','seen')),
  closed_reason TEXT,
  closed_at INTEGER,
  notified_at INTEGER,
  from_scan INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  model TEXT,
  provider TEXT,
  prompt_version INTEGER,
  created_at INTEGER NOT NULL,
  deferred_until INTEGER,
  same_as TEXT,
  broken_due_at INTEGER,
  timed INTEGER NOT NULL DEFAULT 0,
  answers INTEGER,
  settled_by INTEGER,
  settled_at INTEGER,
  holds INTEGER,
  before_day TEXT,
  changed_at INTEGER,
  changed_from TEXT,
  proposal TEXT,
  handed_to TEXT,
  part_of_day TEXT,
  firm INTEGER NOT NULL DEFAULT 1,
  due_day TEXT,
  person_key TEXT,
  arrived_hint INTEGER,
  moved_at INTEGER,
  moved_by INTEGER,
  UNIQUE (message_id, item)
);
INSERT INTO followups_v85 (id, thread_id, message_id, rfc_message_id, item, kind, text, quote, person_name, person_email, sent_at, due_at, dated, state, inbox_state, closed_reason, closed_at, notified_at, from_scan, revision, model, provider, prompt_version, created_at, deferred_until, same_as, broken_due_at, timed, answers, settled_by, settled_at, holds, before_day, changed_at, changed_from, proposal, handed_to, part_of_day)
  SELECT id, thread_id, message_id, rfc_message_id, item, kind, text, quote, person_name, person_email, sent_at, due_at, dated, state, inbox_state, closed_reason, closed_at, notified_at, from_scan, revision, model, provider, prompt_version, created_at, deferred_until, same_as, broken_due_at, timed, answers, settled_by, settled_at, holds, before_day, changed_at, changed_from, proposal, handed_to, part_of_day FROM followups;
INSERT INTO sqlite_sequence (name, seq) SELECT 'followups_v85', seq FROM sqlite_sequence WHERE name = 'followups' AND NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'followups_v85');
UPDATE sqlite_sequence SET seq = max(seq, (SELECT coalesce(max(seq), 0) FROM sqlite_sequence WHERE name = 'followups')) WHERE name = 'followups_v85';
DROP TABLE followups;
ALTER TABLE followups_v85 RENAME TO followups;
CREATE INDEX followups_active ON followups(due_at, id) WHERE state IN ('open','due');
CREATE INDEX followups_answers ON followups(answers) WHERE answers IS NOT NULL;
CREATE INDEX followups_closed ON followups(closed_at DESC, id DESC) WHERE kind = 'promise' AND state IN ('done','dismissed');
CREATE INDEX followups_same ON followups(same_as) WHERE same_as IS NOT NULL;
CREATE INDEX followups_thread ON followups(thread_id, state);
CREATE INDEX followups_top ON followups(thread_id) WHERE inbox_state = 'onTop';
CREATE INDEX followups_owed ON followups(person_key) WHERE kind = 'theirs' AND state IN ('open','due');
CREATE TABLE ai_owed_mail (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  sender_key TEXT NOT NULL,
  arrived_at INTEGER NOT NULL,
  queued_at INTEGER NOT NULL,
  source TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX ai_owed_mail_order ON ai_owed_mail(arrived_at, message_id);
CREATE INDEX ai_owed_mail_thread ON ai_owed_mail(thread_id);
` },
  // plan 319: what the user tells the AI belongs in a category; free text, no CHECK (plan 267)
  { version: 86, name: "A category's note for the AI (plan 319)", sql: `
ALTER TABLE categories ADD COLUMN ai_note TEXT;
` },
  // plan 339: a ready reply's ways to answer, as JSON the store checks (plan 267); nothing rewritten
  { version: 87, name: "A ready reply's answers (plan 339)", sql: `
ALTER TABLE ai_prepared_replies ADD COLUMN answers_json TEXT;
` },
  // plan 351: a draft's own signature choice, as JSON the store checks (plan 267); null follows the account's default
  { version: 88, name: "A draft's signature (plan 351)", sql: `
ALTER TABLE drafts ADD COLUMN signature_json TEXT;
` },
  // plan 320 §5.3: the records layer's local store, per Terno account (`acct`), never per mail account. `sync_local` is the
  // one mirror: a record's newest clock, live or deleted, its raw value whole, `holds`, and for a thread record its local
  // thread (none: waiting for its mail; a thread that goes sets it back to none) and anchors (JSON, the app checks them).
  // `sync_anchor` is the anchors' index for the records that wait, kept by triggers from the mirror alone (an anchor list
  // can't be indexed in place). `sync_outbox` queues pushes, one row per record, `version` moving on with each edit.
  // `sync_state` holds small values per account. Kinds and state keys are descriptive: no CHECK (plan 267). Shape only.
  { version: 89, name: "Records sync: the local mirror, the push queue and state (plan 320)", sql: `
CREATE TABLE sync_local (
  acct TEXT NOT NULL,
  kind TEXT NOT NULL,
  stable_key TEXT NOT NULL,
  hlc TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
  value TEXT NOT NULL,
  holds TEXT NOT NULL DEFAULT '',
  thread_id INTEGER REFERENCES threads(id) ON DELETE SET NULL,
  anchors TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (acct, kind, stable_key)
);
CREATE INDEX sync_local_thread ON sync_local(thread_id) WHERE thread_id IS NOT NULL;
CREATE INDEX sync_local_waiting ON sync_local(acct, updated_at) WHERE thread_id IS NULL AND anchors IS NOT NULL;
CREATE TABLE sync_anchor (
  acct TEXT NOT NULL,
  msg_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  stable_key TEXT NOT NULL,
  PRIMARY KEY (acct, msg_key, kind, stable_key)
) WITHOUT ROWID;
CREATE INDEX sync_anchor_record ON sync_anchor(acct, kind, stable_key);
CREATE TRIGGER sync_local_anchor_ai AFTER INSERT ON sync_local WHEN NEW.thread_id IS NULL AND NEW.anchors IS NOT NULL BEGIN
  INSERT OR IGNORE INTO sync_anchor (acct, msg_key, kind, stable_key)
    SELECT NEW.acct, value, NEW.kind, NEW.stable_key FROM json_each(NEW.anchors) WHERE type = 'text' AND value <> '' GROUP BY value ORDER BY min(key) LIMIT 20;
END;
CREATE TRIGGER sync_local_anchor_ad AFTER DELETE ON sync_local WHEN OLD.thread_id IS NULL AND OLD.anchors IS NOT NULL BEGIN
  DELETE FROM sync_anchor WHERE acct = OLD.acct AND kind = OLD.kind AND stable_key = OLD.stable_key;
END;
CREATE TRIGGER sync_local_anchor_au AFTER UPDATE OF thread_id, anchors ON sync_local WHEN OLD.thread_id IS NOT NEW.thread_id OR OLD.anchors IS NOT NEW.anchors BEGIN
  DELETE FROM sync_anchor WHERE acct = OLD.acct AND kind = OLD.kind AND stable_key = OLD.stable_key;
  INSERT OR IGNORE INTO sync_anchor (acct, msg_key, kind, stable_key)
    SELECT NEW.acct, value, NEW.kind, NEW.stable_key FROM json_each(NEW.anchors) WHERE NEW.thread_id IS NULL AND NEW.anchors IS NOT NULL AND type = 'text' AND value <> '' GROUP BY value ORDER BY min(key) LIMIT 20;
END;
CREATE TABLE sync_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  acct TEXT NOT NULL,
  kind TEXT NOT NULL,
  stable_key TEXT NOT NULL,
  hlc TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (acct, kind, stable_key)
);
CREATE INDEX sync_outbox_order ON sync_outbox(acct, id);
CREATE TABLE sync_state (
  acct TEXT NOT NULL,
  k TEXT NOT NULL,
  v TEXT NOT NULL,
  PRIMARY KEY (acct, k)
) WITHOUT ROWID;
` },
  // plan 321 §5: a live forward's eligibility mark keeps the mail server's receive time (Gmail's internalDate, IMAP's
  // INTERNALDATE, Graph's receivedDateTime), the one time every device agrees on; null when the provider gave none. Shape only.
  { version: 90, name: "Forward marks keep the server's receive time (plan 321)", sql: `
ALTER TABLE forward_eligible ADD COLUMN received_at INTEGER;
` },
  // plan 321 §1: categories and filters named alike on every device (a UUID the app fills in background slices, plan 112;
  // new rows get one), and live mail a body filter may still act on (§5: on a syncing device a filter's mailbox actions run
  // only on live mail; a body that arrives later is acted on only when its message came in live). Shape only.
  { version: 91, name: "Categories and filters on every device (plan 321)", sql: `
ALTER TABLE categories ADD COLUMN sync_id TEXT;
CREATE UNIQUE INDEX categories_sync_id ON categories(sync_id) WHERE sync_id IS NOT NULL;
ALTER TABLE filters ADD COLUMN sync_id TEXT;
CREATE UNIQUE INDEX filters_sync_id ON filters(sync_id) WHERE sync_id IS NOT NULL;
CREATE TABLE filter_live (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  at INTEGER NOT NULL
);
CREATE INDEX filter_live_at ON filter_live(at);
` },
  // plan 320 §6: an AI row as the person's acts on it are named across devices, frozen when it was read: a dated item's words
  // and due day, a follow-up's due day (a later mail's move and the person's Change… rewrite the live ones). Written by every
  // insert from now on; a row read before reads as none, and its words and day stand for them. Shape only.
  { version: 92, name: "AI rows keep their words and day as read (plan 320)", sql: `
ALTER TABLE dated_items ADD COLUMN born_text TEXT;
ALTER TABLE dated_items ADD COLUMN born_day TEXT;
ALTER TABLE followups ADD COLUMN born_day TEXT;
` },
  // plan 369: how much an Ask answer read (every match, or the best few), so Search older mail reads as much again. A
  // descriptive value (plan 267): no CHECK list, the store reads anything but "all" as the best few, and so do rows from before. Shape only.
  { version: 93, name: "Ask remembers how much it read (plan 369)", sql: `
ALTER TABLE ai_turns ADD COLUMN reach TEXT;
` },
  // plan 391: Sent is ordered by the last message you sent, not the newest of any kind. `sent_date` is written by
  // recomputeThreads; NULL reads as the thread's last date (the order from before), so a thread from before keeps its
  // place until the backfill's slices (rebuildFolders, plan 112) fill it. Its indexes, of every account and of one (a
  // space reads each account's), carry what the quick filters and the hidden accounts test, so a sparse filter walks the
  // index alone. Shape only.
  { version: 94, name: "Sent ordered by your last sent message (plan 391)", sql: `
ALTER TABLE threads ADD COLUMN sent_date INTEGER;
CREATE INDEX threads_sent_on ON threads(coalesce(sent_date, last_date) DESC, id DESC, account_id, unread_count, is_starred, has_attachments, person, waiting_since, last_date) WHERE has_sent = 1 AND in_trash = 0 AND in_spam = 0;
CREATE INDEX threads_acct_sent_on ON threads(account_id, coalesce(sent_date, last_date) DESC, id DESC, unread_count, is_starred, has_attachments, person, waiting_since, last_date) WHERE has_sent = 1 AND in_trash = 0 AND in_spam = 0;
CREATE TABLE sent_dates_backfill (after_id INTEGER NOT NULL);
INSERT INTO sent_dates_backfill (after_id) SELECT 0 WHERE EXISTS (SELECT 1 FROM threads WHERE has_sent = 1 AND in_trash = 0 AND in_spam = 0);
` },
  // plan 371: a scheduled send kept by every device holding its account. The scheduling device's row keeps the send's sync
  // id, revision and Message-ID (null: it sends from here alone); another device's send is a row of its own here, never a
  // made-up draft; and each claim this device asks for is kept first, linked to the send it queued, until the server took
  // its report. `outcome` is a descriptive value (plan 267): no CHECK list, the store reads anything else as not known yet.
  // Shape only.
  { version: 95, name: "Send later kept by every device (plan 371)", sql: `
ALTER TABLE scheduled_sends ADD COLUMN sync_id TEXT;
ALTER TABLE scheduled_sends ADD COLUMN sync_rev INTEGER;
ALTER TABLE scheduled_sends ADD COLUMN message_id TEXT;
CREATE TABLE shared_sends (
  send_id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  send_at INTEGER NOT NULL,
  record_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX shared_sends_account ON shared_sends(account_id);
CREATE TABLE send_reports (
  send_id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  attempt TEXT NOT NULL,
  op_id TEXT,
  outcome TEXT,
  detail TEXT,
  at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX send_reports_op ON send_reports(op_id) WHERE op_id IS NOT NULL;
` },
  // plan 371, Astra's review: a shared send keeps the Terno account it's shared under (5), when its id was minted on the
  // server's clock (1), the revision the server took (7) and a cancel asked while the server couldn't be reached (3);
  // another device's send and each claim keep their Terno account (5); and a cancel a draft's edit or deletion asked of
  // the server is kept until the server answers (6). Shape only.
  { version: 96, name: "Send later held to one Terno account and its cancels kept (plan 371)", sql: `
ALTER TABLE scheduled_sends ADD COLUMN sync_acct TEXT;
ALTER TABLE scheduled_sends ADD COLUMN minted_at INTEGER;
ALTER TABLE scheduled_sends ADD COLUMN pub_rev INTEGER;
ALTER TABLE scheduled_sends ADD COLUMN cancel_at INTEGER;
ALTER TABLE shared_sends ADD COLUMN acct TEXT NOT NULL DEFAULT '';
ALTER TABLE send_reports ADD COLUMN acct TEXT NOT NULL DEFAULT '';
CREATE TABLE send_cancels (
  send_id TEXT PRIMARY KEY,
  acct TEXT NOT NULL
) WITHOUT ROWID;
` },
  // plan 419: a thread's newsletter fact (NULL until worked out: in the Inbox's main part, nothing hidden on a guess) and
  // the sender it names, written with the other facts; the facts backfill fills a thread from before in its own slices
  // (`threads_news_pending`), never Waiting's count. The lists' partial indexes carry what the reader tests at read
  // (starred, answered, Social, the sender), so a page and a count walk the index alone. Shape only.
  { version: 97, name: "Newsletters apart in the phone's Inbox (plan 419)", sql: `
ALTER TABLE threads ADD COLUMN newsletter INTEGER;
ALTER TABLE threads ADD COLUMN newsletter_from TEXT;
CREATE INDEX threads_news_date ON threads(last_date DESC, id DESC, account_id, unread_count, is_starred, has_sent, tab, newsletter_from) WHERE in_inbox = 1 AND newsletter = 1;
CREATE INDEX threads_news_acct ON threads(account_id, last_date DESC, id DESC, unread_count, is_starred, has_sent, tab, newsletter_from) WHERE in_inbox = 1 AND newsletter = 1;
CREATE INDEX threads_news_id ON threads(id, account_id, unread_count, is_starred, has_sent, tab, newsletter_from) WHERE in_inbox = 1 AND newsletter = 1;
CREATE INDEX threads_news_pending ON threads(last_date DESC, id DESC) WHERE newsletter IS NULL;
` },
  // plan 420: what the person finished before a device synced goes up to their other devices. Each table's rows the person
  // closed (theirs, or a Hand to…), the newest closing first, so a page walks only those (`today.decided`); and the acts
  // waiting for their row by clock, for their own expiry and bound (`pruneWaitingActs`), apart from the other waiting
  // records'. Indexes only (shape), each partial: what they cover is a few thousand rows at 50k.
  { version: 98, name: "What you finished goes to your other devices (plan 420)", sql: `
CREATE INDEX dated_decided ON dated_items(closed_at DESC, id DESC) WHERE closed_at IS NOT NULL AND ((closed_reason = 'user' AND state IN ('done', 'dismissed')) OR (closed_reason = 'handed' AND state = 'done'));
CREATE INDEX followups_decided ON followups(closed_at DESC, id DESC) WHERE closed_at IS NOT NULL AND ((closed_reason = 'user' AND state IN ('done', 'dismissed')) OR (closed_reason = 'handed' AND state = 'done'));
CREATE INDEX wanted_decided ON wanted_items(closed_at DESC, id DESC) WHERE closed_at IS NOT NULL AND ((closed_reason = 'user' AND state IN ('done', 'dismissed')) OR (closed_reason = 'handed' AND state = 'done'));
CREATE INDEX sync_local_acts_waiting ON sync_local(acct, hlc) WHERE kind = 'act' AND thread_id IS NULL AND anchors IS NOT NULL;
` },
  // plan 433: what a draft's before-you-send line was told already (×, Read it), as JSON the store checks (plan 267)
  { version: 99, name: "A draft's dismissed checks (plan 433)", sql: `
ALTER TABLE drafts ADD COLUMN checks_json TEXT;
` },
  // plan 435: a scheduled send that goes only if nobody replies keeps the lines a reply must pass: its conversation's newest
  // date when it was scheduled (what other devices compare), and the newest message row then (here, anything that came in
  // since counts, whatever its date says); NULL: unconditional. Shape only.
  { version: 100, name: "Send later only if they haven't replied (plan 435)", sql: `
ALTER TABLE scheduled_sends ADD COLUMN unless_after INTEGER;
ALTER TABLE scheduled_sends ADD COLUMN unless_id INTEGER;
` },
  // plan 464: what an account has read of each invitation's event (by UID and RECURRENCE-ID, '' the series): the newest
  // revision seen and whether it's a cancellation, and the answer Terno sent (written with its send). A new table: shape
  // only. `answer` is descriptive (the store checks it, plan 267); `cancelled` a boolean.
  { version: 101, name: "Answers to invitations (plan 464)", sql: `
CREATE TABLE invitation_events (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  uid TEXT NOT NULL,
  recurrence_id TEXT NOT NULL DEFAULT '',
  seen_sequence INTEGER NOT NULL,
  seen_stamp TEXT NOT NULL,
  cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0, 1)),
  answer TEXT,
  answer_sequence INTEGER,
  answer_stamp TEXT,
  reply_stamp TEXT,
  answered_at INTEGER,
  op_id TEXT,
  prev_answer TEXT,
  prev_answer_sequence INTEGER,
  prev_answer_stamp TEXT,
  prev_op_id TEXT,
  PRIMARY KEY (account_id, uid, recurrence_id)
) WITHOUT ROWID;
` },
  // plan 483: a category's unread count is its Inbox's (its list), so the category counts' covering index holds in_inbox
  // too: one walk gives the total and the Inbox's unread, no table reads. An index rebuilt: shape only.
  { version: 102, name: "Category counts cover the Inbox (plan 483)", sql: `
DROP INDEX threads_category_counts;
CREATE INDEX threads_category_counts ON threads(id, in_inbox, unread_count) WHERE in_trash = 0 AND in_spam = 0;
` },
  // plan 484: addresses that reach an account (a forward, an alias), learned from mail; the mail already stored is read by
  // a background slice, newest first, from the id this step names (shape only: no row of mail is touched here)
  { version: 103, name: "Addresses that reach you (plan 484)", sql: `
CREATE TABLE route_evidence (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  domain TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (account_id, address, domain)
) WITHOUT ROWID;
CREATE INDEX route_evidence_at ON route_evidence(at);
CREATE TABLE routes (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  learned_at INTEGER NOT NULL,
  removed_at INTEGER,
  PRIMARY KEY (account_id, address)
) WITHOUT ROWID;
CREATE TABLE route_repairs (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  PRIMARY KEY (account_id, address)
) WITHOUT ROWID;
CREATE TABLE route_rereads (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  queued_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE route_backfill (before_id INTEGER NOT NULL);
INSERT INTO route_backfill (before_id) SELECT id + 1 FROM messages ORDER BY id DESC LIMIT 1;
` },
  { version: 104, name: "Gmail sender on drafts (plan 487)", sql: "ALTER TABLE drafts ADD COLUMN send_as TEXT;" },
  { version: 105, name: "Local SMTP senders (plan 490)", sql: "ALTER TABLE accounts ADD COLUMN native_senders TEXT;" },
  // Older writers would erase connection IDs when changing a different sender (plan 491).
  { version: 106, name: "Shared SMTP login compatibility", sql: "SELECT 1;" },
  // plan 475: the calendar's own tables, empty until Calendar is turned on. Calendars (the Terno calendar of an account,
  // later a provider's), their events (a single event, a series' master, an override by RECURRENCE-ID; times as written,
  // JSON the store checks), and the instances a range reads: derived, rebuilt from the events. A short instance (24 hours
  // or less) is found by its start, a long one by its end, so a week's read is two bounded index scans. New tables: shape
  // only; `source`, `status`, `answer` and `access` are descriptive (plan 267: no CHECK lists), booleans are checked. A
  // removed account leaves its Terno calendar, unbound, with every event (they exist nowhere else: Astra review #1).
  { version: 107, name: "The calendar (plan 475)", sql: `
CREATE TABLE cal_calendars (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sync_id TEXT NOT NULL UNIQUE,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  source TEXT NOT NULL,
  remote_id TEXT,
  name TEXT NOT NULL,
  color TEXT,
  zone TEXT,
  access TEXT NOT NULL DEFAULT 'owner',
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  sync_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX cal_calendars_account ON cal_calendars(account_id);
CREATE UNIQUE INDEX cal_calendars_remote ON cal_calendars(account_id, source, remote_id) WHERE remote_id IS NOT NULL;
CREATE TABLE cal_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sync_id TEXT NOT NULL UNIQUE,
  calendar_id INTEGER NOT NULL REFERENCES cal_calendars(id) ON DELETE CASCADE,
  remote_id TEXT,
  uid TEXT NOT NULL,
  recurrence_id TEXT NOT NULL DEFAULT '',
  start_json TEXT NOT NULL,
  end_json TEXT NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 0 CHECK (all_day IN (0, 1)),
  first_ms INTEGER NOT NULL,
  rrule TEXT,
  until_ms INTEGER,
  expanded_to INTEGER,
  status TEXT NOT NULL DEFAULT 'confirmed',
  my_answer TEXT,
  busy INTEGER NOT NULL DEFAULT 1 CHECK (busy IN (0, 1)),
  title TEXT NOT NULL DEFAULT '',
  location TEXT,
  organizer TEXT,
  etag TEXT,
  sequence INTEGER NOT NULL DEFAULT 0,
  source_message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX cal_events_uid ON cal_events(calendar_id, uid, recurrence_id);
CREATE UNIQUE INDEX cal_events_remote ON cal_events(calendar_id, remote_id) WHERE remote_id IS NOT NULL;
CREATE INDEX cal_events_series ON cal_events(expanded_to) WHERE rrule IS NOT NULL;
CREATE INDEX cal_events_message ON cal_events(source_message_id) WHERE source_message_id IS NOT NULL;
CREATE TABLE cal_instances (
  event_id INTEGER NOT NULL REFERENCES cal_events(id) ON DELETE CASCADE,
  occurrence_key TEXT NOT NULL,
  calendar_id INTEGER NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 0 CHECK (all_day IN (0, 1)),
  long INTEGER NOT NULL DEFAULT 0 CHECK (long IN (0, 1)),
  PRIMARY KEY (event_id, occurrence_key)
) WITHOUT ROWID;
CREATE INDEX cal_instances_short ON cal_instances(start_ms, end_ms) WHERE long = 0;
CREATE INDEX cal_instances_long ON cal_instances(end_ms, start_ms) WHERE long = 1;
` },
  { version: 108, name: "Removed forward attachments on drafts (plan 545)", sql: "ALTER TABLE drafts ADD COLUMN forward_excluded_json TEXT;" },
  {
    version: 109,
    name: "Preserve accented sender addresses with folded search index (plan 546)",
    sql: /* sql */ `
ALTER TABLE messages ADD COLUMN from_email_norm TEXT;
CREATE INDEX messages_from_norm ON messages(coalesce(from_email_norm, from_email));
INSERT OR REPLACE INTO settings (key, value_json) SELECT 'plan546_legacy_max_id', cast(max(id) AS TEXT) FROM messages HAVING max(id) IS NOT NULL;
DROP VIEW messages_fts_src;
CREATE VIEW messages_fts_src AS
  SELECT m.id,
         m.subject,
         m.from_name || ' ' || coalesce(m.from_email_norm, m.from_email) AS from_text,
         m.recipients_text AS recipients,
         coalesce(b.body_text, '') AS body
  FROM messages m LEFT JOIN message_bodies b ON b.message_id = m.id;
DROP TRIGGER messages_fts_ai;
DROP TRIGGER messages_fts_ad;
DROP TRIGGER messages_fts_au;
DROP TRIGGER message_bodies_fts_ai;
DROP TRIGGER message_bodies_fts_au;
DROP TRIGGER message_bodies_fts_ad;
CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  VALUES (new.id, new.subject, new.from_name || ' ' || coalesce(new.from_email_norm, new.from_email),
          coalesce((SELECT tokens FROM recipient_fts_stage WHERE message_id = new.id), new.recipients_text),
          coalesce((SELECT body_text FROM message_bodies WHERE message_id = new.id), ''));
END;
CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_text, recipients, body)
  VALUES ('delete', old.id, old.subject, old.from_name || ' ' || coalesce(old.from_email_norm, old.from_email), old.recipients_text,
          coalesce((SELECT body_text FROM message_bodies WHERE message_id = old.id), ''));
  DELETE FROM message_bodies WHERE message_id = old.id;
  INSERT OR IGNORE INTO search_dirty (kind, id) VALUES (0, old.id);
END;
CREATE TRIGGER messages_fts_au AFTER UPDATE OF subject, from_name, from_email, from_email_norm, recipients_text ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_text, recipients, body)
  VALUES ('delete', old.id, old.subject, old.from_name || ' ' || coalesce(old.from_email_norm, old.from_email), old.recipients_text,
          coalesce((SELECT body_text FROM message_bodies WHERE message_id = old.id), ''));
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  VALUES (new.id, new.subject, new.from_name || ' ' || coalesce(new.from_email_norm, new.from_email), new.recipients_text,
          coalesce((SELECT body_text FROM message_bodies WHERE message_id = new.id), ''));
  INSERT OR IGNORE INTO search_dirty (kind, id) VALUES (0, new.id);
END;
CREATE TRIGGER message_bodies_fts_ai AFTER INSERT ON message_bodies
WHEN coalesce(new.body_text, '') != '' AND EXISTS (SELECT 1 FROM messages WHERE id = new.message_id) BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_text, recipients, body)
  SELECT 'delete', m.id, m.subject, m.from_name || ' ' || coalesce(m.from_email_norm, m.from_email), m.recipients_text, '' FROM messages m WHERE m.id = new.message_id;
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  SELECT m.id, m.subject, m.from_name || ' ' || coalesce(m.from_email_norm, m.from_email), m.recipients_text, new.body_text FROM messages m WHERE m.id = new.message_id;
  INSERT INTO search_dirty (kind, id) SELECT 0, new.message_id WHERE NOT EXISTS (SELECT 1 FROM search_dirty WHERE kind = 0 AND id = new.message_id);
END;
CREATE TRIGGER message_bodies_fts_au AFTER UPDATE OF body_text ON message_bodies
WHEN coalesce(old.body_text, '') != coalesce(new.body_text, '') AND EXISTS (SELECT 1 FROM messages WHERE id = new.message_id) BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_text, recipients, body)
  SELECT 'delete', m.id, m.subject, m.from_name || ' ' || coalesce(m.from_email_norm, m.from_email), m.recipients_text, coalesce(old.body_text, '') FROM messages m WHERE m.id = new.message_id;
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  SELECT m.id, m.subject, m.from_name || ' ' || coalesce(m.from_email_norm, m.from_email), m.recipients_text, coalesce(new.body_text, '') FROM messages m WHERE m.id = new.message_id;
  INSERT INTO search_dirty (kind, id) SELECT 0, new.message_id WHERE NOT EXISTS (SELECT 1 FROM search_dirty WHERE kind = 0 AND id = new.message_id);
END;
CREATE TRIGGER message_bodies_fts_ad AFTER DELETE ON message_bodies
WHEN coalesce(old.body_text, '') != '' AND EXISTS (SELECT 1 FROM messages WHERE id = old.message_id) BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, subject, from_text, recipients, body)
  SELECT 'delete', m.id, m.subject, m.from_name || ' ' || coalesce(m.from_email_norm, m.from_email), m.recipients_text, old.body_text FROM messages m WHERE m.id = old.message_id;
  INSERT INTO messages_fts(rowid, subject, from_text, recipients, body)
  SELECT m.id, m.subject, m.from_name || ' ' || coalesce(m.from_email_norm, m.from_email), m.recipients_text, '' FROM messages m WHERE m.id = old.message_id;
  INSERT INTO search_dirty (kind, id) SELECT 0, old.message_id WHERE NOT EXISTS (SELECT 1 FROM search_dirty WHERE kind = 0 AND id = old.message_id);
END;
`,
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

/**
 * The last migration that changed what the instant search index holds (its
 * snapshots carry it). v8 only touched the move journal: snapshots written
 * at v7 stay valid, so an upgrade restores instead of rebuilding.
 */
export const SEARCH_SCHEMA_VERSION = 7;

/** One step as an upgrade runs it (the perf gate times this very path). */
export function runMigration(db: Db, m: Migration): void {
  // plan 259: a pragma inside a transaction is ignored, so this is set before it, and proven before anything is dropped
  const keysWere = m.rebuildsReferenced && Number(db.get<{ foreign_keys: number }>("PRAGMA foreign_keys")!.foreign_keys);
  try {
    if (m.rebuildsReferenced) {
      db.exec("PRAGMA foreign_keys = OFF");
      if (Number(db.get<{ foreign_keys: number }>("PRAGMA foreign_keys")!.foreign_keys) !== 0) throw new Error("foreign keys stayed on: the rebuild would cascade");
    }
    db.tx(() => {
      db.exec(m.sql);
      // the rebuilt tables' own references (review round 3: never the whole file's, a scan of every row at 50k);
      // what references them keeps its rows' parents, each copied with its id
      for (const table of m.rebuildsReferenced ?? []) if (db.all(`PRAGMA foreign_key_check("${table}")`).length) throw new Error(`the rebuild of ${table} left references without their rows`);
      db.exec(`PRAGMA user_version = ${m.version}`);
    });
  } catch (error) {
    // plan 95: the step rolled back (the file is at the step before); the window says which, and why
    throw new MigrationError(m.version, m.name, error);
  } finally {
    if (keysWere) db.exec("PRAGMA foreign_keys = ON");
  }
}

/**
 * The phone's TestFlight builds before the rebase onto plan 391 numbered plan 371's two steps 94 and 95 (plan 399): a
 * mailbox one of them left at 94 or 95 has those steps and not 391's, so the next step it would take (today's 96, or 95)
 * is one it already has. It takes 391's step in that place and goes on from there. Known by its shape: plan 371's table
 * without 391's column. Shape only.
 */
function renumbered(db: Db, from: number): number {
  if (from !== 94 && from !== 95) return from;
  const has371 = db.get("SELECT 1 AS x FROM sqlite_schema WHERE type = 'table' AND name = 'shared_sends'") !== undefined;
  const has391 = db.all<{ name: string }>("PRAGMA table_info(threads)").some((c) => c.name === "sent_date");
  if (!has371 || has391) return from;
  runMigration(db, { ...MIGRATIONS.find((m) => m.version === 94)!, version: from + 1 });
  return from + 1;
}

export function migrate(db: Db): { from: number; to: number } {
  const was = Number((db.get<{ user_version: number }>("PRAGMA user_version"))!.user_version);
  if (was > SCHEMA_VERSION) throw new SchemaNewerError(was, SCHEMA_VERSION);
  const from = renumbered(db, was);
  for (const m of MIGRATIONS) if (m.version > from) runMigration(db, m);
  if (was !== SCHEMA_VERSION) {
    // plan 267: nothing prepared against the old shape is used against the new one
    db.resetStatements();
    db.exec("PRAGMA optimize");
  }
  return { from: was, to: SCHEMA_VERSION };
}

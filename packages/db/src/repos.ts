import { nativePrefs } from "@terno/core";
import { copyOpAdmission, nextFilterState, readRuleState, type OpAdmission } from "@terno/store";
import { keepCancel } from "./scheduled";
import { filterForwardChanged, forwardRuleGone, forwardRuleStopped } from "./forwards";
import { assetError, bindFlagTarget, linkAssets, localFlagIntent, operationFlagFields, settleFlagEffects, validateAssets, type LocalFlagField } from "@terno/store";
import { sqlFlags } from "./flag-intents";
import { RpcError } from "@terno/core/rpc";
import { isAccountKind, OAUTH_KINDS } from "@terno/core";
import { L } from "@terno/i18n";
import { sqlAssets } from "./attachments";
import {
  accountPrefs,
  canonicalMessageId,
  parseHandoff,
  draftChecksSchema,
  draftSignatureSchema,
  forwardExcludedJson,
  withAccountPrefs,
  patchesAccountPrefs,
  type Account,
  type AccountKind,
  type AccountPatch,
  type AccountPrefs,
  type AccountSyncState,
  type Category,
  type CategoryColor,
  type CategoryPatch,
  categoryColor,
  filterState,
  sameFilterState,
  type Filter,
  type FilterRule,
  type FilterSave,
  type FilterState,
  type OpState,
  type UserActionKind,
} from "@terno/core";
import { addToCategory, removeFromCategory, type AddedBy } from "./categorize";
import { AWAITING_AUTH, AWAITING_HOME, AWAITING_NETWORK, AWAITING_IDENTITY, DEFERRED_RETRY_MS, type DraftInput, type DraftRow, type OpPark, type OpRow } from "@terno/store";
import { placeholders, type Db, type Param } from "./sqlite";

export type { DraftRow, OpRow } from "@terno/store";

// ───────────────────────────── accounts ─────────────────────────────

interface AccountRow {
  native_senders: string | null;
  id: number;
  kind: AccountKind;
  email: string;
  display_name: string;
  color: string;
  sync_state: string;
  provider_config: string;
  secret_ref: string | null;
}

const DEFAULT_SYNC: AccountSyncState = { status: "idle", syncedSince: null, bodiesPending: 0, lastError: null, lastSyncAt: null };

function toAccount(r: AccountRow): Account {
  return {
    id: r.id,
    kind: r.kind,
    email: r.email,
    displayName: r.display_name,
    color: categoryColor(r.color),
    ...nativePrefs(r.native_senders),
    ...accountPrefs(JSON.parse(r.provider_config) as AccountPrefs, r.display_name),
    syncState: { ...DEFAULT_SYNC, ...JSON.parse(r.sync_state) },
  };
}

export function listAccounts(db: Db): Account[] {
  return db.all<AccountRow>("SELECT * FROM accounts ORDER BY position, id").map(toAccount);
}

export function getAccount(db: Db, id: number): Account | null {
  const r = db.get<AccountRow>("SELECT * FROM accounts WHERE id = ?", id);
  return r ? toAccount(r) : null;
}

export function getAccountConfig<T>(db: Db, id: number): { config: T; secretRef: string | null } | null {
  const r = db.get<AccountRow>("SELECT provider_config, secret_ref FROM accounts WHERE id = ?", id);
  return r ? { config: JSON.parse(r.provider_config) as T, secretRef: r.secret_ref } : null;
}

/**
 * Account ids are never reused (SQLite would hand out the max rowid again after
 * a delete): secrets, ops and the owner refer to accounts by id, and a pending
 * verification must never land on an unrelated replacement account.
 */
function nextAccountId(db: Db): number {
  const stored = db.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key = 'account_id_hwm'");
  const next = Math.max(stored ? Number(JSON.parse(stored.value_json)) : 0, db.get<{ m: number | null }>("SELECT max(id) AS m FROM accounts")!.m ?? 0) + 1;
  db.run("INSERT OR REPLACE INTO settings (key, value_json) VALUES ('account_id_hwm', ?)", JSON.stringify(next));
  return next;
}

export function createAccount(
  db: Db,
  a: { kind: AccountKind; email: string; displayName: string; color: string; providerConfig?: unknown; secretRef?: string | null },
  now = Date.now(),
): Account {
  // plan 259: the database keeps no list of kinds since v81; the store checks what it writes
  if (!isAccountKind(a.kind)) throw new Error("Unknown account kind");
  return db.tx(() => {
    const id = nextAccountId(db);
    const position = db.get<{ p: number }>("SELECT coalesce(max(position), -1) + 1 AS p FROM accounts")!.p;
    db.run(
      `INSERT INTO accounts (id, kind, email, display_name, color, provider_config, secret_ref, position, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      id,
      a.kind,
      a.email.toLowerCase(),
      a.displayName,
      a.color,
      JSON.stringify(a.providerConfig ?? {}),
      a.secretRef ?? null,
      position,
      now,
    );
    return getAccount(db, id)!;
  });
}

/** What identifies one specific account over time (ids alone are not enough across a remove + add). */
export function accountStamp(db: Db, id: number): { id: number; email: string; createdAt: number } | null {
  const r = db.get<{ email: string; created_at: number }>("SELECT email, created_at FROM accounts WHERE id = ?", id);
  return r ? { id, email: r.email, createdAt: r.created_at } : null;
}

export function updateAccount(db: Db, id: number, patch: AccountPatch): Account | null {
  return db.tx(() => {
    const row = db.get<{ provider_config: string }>("SELECT provider_config FROM accounts WHERE id = ?", id);
    if (!row) return null;
    if (patch.displayName !== undefined) db.run("UPDATE accounts SET display_name = ? WHERE id = ?", patch.displayName, id);
    if (patch.color !== undefined) db.run("UPDATE accounts SET color = ? WHERE id = ?", patch.color, id);
    if (patchesAccountPrefs(patch)) {
      db.run("UPDATE accounts SET provider_config = ? WHERE id = ?", JSON.stringify(withAccountPrefs(JSON.parse(row.provider_config) as AccountPrefs, patch)), id);
    }
    return getAccount(db, id);
  });
}

export function setAccountSyncState(db: Db, id: number, patch: Partial<AccountSyncState>): void {
  const current = getAccount(db, id);
  if (!current) return;
  db.run("UPDATE accounts SET sync_state = ? WHERE id = ?", JSON.stringify({ ...current.syncState, ...patch }), id);
}

export function setAccountProviderConfig(db: Db, id: number, config: unknown): void {
  db.run("UPDATE accounts SET provider_config = ? WHERE id = ?", JSON.stringify(config), id);
}

/** The sync cursor, merged into the stored config inside one transaction (a preference saved meanwhile stays). */
export function setAccountCursor(db: Db, id: number, cursor: unknown): void {
  db.tx(() => {
    const row = db.get<{ provider_config: string }>("SELECT provider_config FROM accounts WHERE id = ?", id);
    if (row) db.run("UPDATE accounts SET provider_config = ? WHERE id = ?", JSON.stringify({ ...(JSON.parse(row.provider_config) as object), cursor }), id);
  });
}

export function removeAccount(db: Db, id: number): void {
  // cascades to threads, messages, ops, drafts; FTS rows go via the delete trigger
  db.tx(() => {
    db.run("DELETE FROM messages WHERE account_id = ?", id);
    db.run("DELETE FROM accounts WHERE id = ?", id);
  });
}

/** Plan 169: positions in the given order; accounts it leaves out keep their order after those. */
export function reorderAccounts(db: Db, ids: readonly number[]): Account[] {
  return db.tx(() => {
    const current = listAccounts(db).map((a) => a.id);
    const order = [...new Set(ids.filter((id) => current.includes(id))), ...current.filter((id) => !ids.includes(id))];
    order.forEach((id, position) => db.run("UPDATE accounts SET position = ? WHERE id = ?", position, id));
    return listAccounts(db);
  });
}

// ───────────────────────────── categories ─────────────────────────────

export function listCategories(db: Db): Category[] {
  return db
    .all<Category & { auto_apply: number; show_in_inbox: number; forward_json: string | null; ai_note: string | null; sync_id: string | null }>("SELECT id, name, color, position, auto_apply, show_in_inbox, forward_json, ai_note, sync_id FROM categories ORDER BY position, id")
    .map(({ auto_apply, show_in_inbox, forward_json, ai_note, sync_id, ...c }) => {
      const forward = readRuleState(forward_json);
      return { ...c, color: categoryColor(c.color), autoApply: auto_apply === 1, showInInbox: show_in_inbox === 1, ...(forward && { forward: { addresses: forward.addresses ?? [], enabled: forward.enabled, since: forward.since } }), ...(ai_note && { aiNote: ai_note }), ...(sync_id && { syncId: sync_id }) };
    });
}

/** `syncId` (plan 321): another device's category, under its name there; absent: a new one */
export function createCategory(db: Db, name: string, color: CategoryColor, { showInInbox = true, syncId }: { showInInbox?: boolean; syncId?: string } = {}): Category {
  return db.tx(() => {
    const position = db.get<{ p: number }>("SELECT coalesce(max(position), -1) + 1 AS p FROM categories")!.p;
    const id = db.get<{ last_id: number }>("SELECT last_id FROM category_counter WHERE id = 1")!.last_id + 1;
    if (!Number.isSafeInteger(id)) throw new Error("Category identity space exhausted");
    const sync = syncId ?? db.uuid();
    db.run("INSERT INTO categories (id, name, color, position, show_in_inbox, sync_id) VALUES (?, ?, ?, ?, ?, ?)", id, name, color, position, showInInbox ? 1 : 0, sync);
    return { id, name, color: categoryColor(color), position, autoApply: true, showInInbox, syncId: sync };
  });
}

export function updateCategory(db: Db, id: number, patch: CategoryPatch): Category | null {
  if (patch.name !== undefined) db.run("UPDATE categories SET name = ? WHERE id = ?", patch.name, id);
  if (patch.color !== undefined) db.run("UPDATE categories SET color = ? WHERE id = ?", patch.color, id);
  if (patch.position !== undefined) db.run("UPDATE categories SET position = ? WHERE id = ?", patch.position, id);
  if (patch.autoApply !== undefined) db.run("UPDATE categories SET auto_apply = ? WHERE id = ?", patch.autoApply ? 1 : 0, id);
  if (patch.showInInbox !== undefined) db.run("UPDATE categories SET show_in_inbox = ? WHERE id = ?", patch.showInInbox ? 1 : 0, id);
  if (patch.aiNote !== undefined) db.run("UPDATE categories SET ai_note = ? WHERE id = ?", patch.aiNote?.trim() || null, id);
  return listCategories(db).find((c) => c.id === id) ?? null;
}

/** Positions in the given order; categories it leaves out keep their order after those. */
export function reorderCategories(db: Db, ids: readonly number[]): Category[] {
  return db.tx(() => {
    const current = listCategories(db).map((c) => c.id);
    const order = [...new Set(ids.filter((id) => current.includes(id))), ...current.filter((id) => !ids.includes(id))];
    order.forEach((id, position) => db.run("UPDATE categories SET position = ? WHERE id = ?", position, id));
    return listCategories(db);
  });
}

export function deleteCategory(db: Db, id: number): void {
  db.run("DELETE FROM categories WHERE id = ?", id);
}

/** Adds threads (explicit origins also record training examples); returns how many were new. */
export function addThreadsToCategory(db: Db, categoryId: number, threadIds: readonly number[], addedBy: AddedBy, now = Date.now()): number {
  return addToCategory(db, { categoryId, threadIds, addedBy, now }).added.length;
}

/** A user removal: recorded as a negative example. */
export function removeThreadsFromCategory(db: Db, categoryId: number, threadIds: readonly number[], now = Date.now()): number {
  return removeFromCategory(db, { categoryId, threadIds, reason: "user", now }).removed.length;
}

export function dismissSuggestion(db: Db, key: string, now = Date.now()): void {
  db.run("INSERT OR REPLACE INTO dismissed_suggestions (key, at) VALUES (?, ?)", key, now);
}

export function dismissedKeys(db: Db): Set<string> {
  return new Set(db.all<{ key: string }>("SELECT key FROM dismissed_suggestions").map((r) => r.key));
}

// ───────────────────────────── filters ─────────────────────────────

interface FilterRow {
  id: number;
  name: string;
  enabled: number;
  source: Filter["source"];
  rule_json: string;
  hits: number;
  created_at: number;
  learned_key: string | null;
  auto: number;
  forward_json: string | null;
  sync_id: string | null;
}

function toFilter(r: FilterRow): Filter {
  return {
    id: r.id,
    name: r.name,
    enabled: r.enabled === 1,
    source: r.source,
    auto: r.auto === 1,
    rule: JSON.parse(r.rule_json) as FilterRule,
    hits: r.hits,
    createdAt: r.created_at,
    ...(readRuleState(r.forward_json)?.enabled === false && { forwardPaused: true }),
    ...(readRuleState(r.forward_json) && { forwardSince: readRuleState(r.forward_json)!.since }),
    ...(r.sync_id && { syncId: r.sync_id }),
    ...(r.learned_key && { learnedKey: r.learned_key }),
  };
}

export function listFilters(db: Db): Filter[] {
  return db.all<FilterRow>("SELECT * FROM filters ORDER BY position, id").map(toFilter);
}

export function getFilter(db: Db, id: number): Filter | null {
  const r = db.get<FilterRow>("SELECT * FROM filters WHERE id = ?", id);
  return r ? toFilter(r) : null;
}

export function saveFilter(db: Db, f: FilterSave, now = Date.now()): Filter {
  return db.tx(() => {
    if (f.id !== undefined) {
      const previous = getFilter(db, f.id);
      // plan 90: an automatic write only lands on the filter it read (an edit or a deletion meanwhile wins)
      if (f.expect && (!previous || !sameFilterState(filterState(previous), f.expect))) throw new RpcError("CANCELLED", L("errors.filterChanged"));
      // A changed rule is a different filter: forget what the old definition was applied to (a retarget keeps it, plan 90).
      if (previous && JSON.stringify(previous.rule) !== JSON.stringify(f.rule) && !f.keepApplications) db.run("DELETE FROM filter_applications WHERE filter_id = ?", f.id);
      db.run(
        "UPDATE filters SET name = ?, enabled = ?, source = ?, rule_json = ?, auto = coalesce(?, auto) WHERE id = ?",
        f.name,
        f.enabled ? 1 : 0,
        f.source,
        JSON.stringify(f.rule),
        f.auto === undefined ? null : f.auto ? 1 : 0,
        f.id,
      );
      saveFilterForward(db, f.id, previous?.enabled ?? false, now, f.forwardPaused === true);
      return getFilter(db, f.id)!;
    }
    const position = db.get<{ p: number }>("SELECT coalesce(max(position), -1) + 1 AS p FROM filters")!.p;
    const id = db.run(
      "INSERT INTO filters (name, enabled, source, auto, rule_json, learned_key, position, created_at, sync_id) VALUES (?,?,?,?,?,?,?,?,?)",
      f.name,
      f.enabled ? 1 : 0,
      f.source,
      f.auto ? 1 : 0,
      JSON.stringify(f.rule),
      f.learnedKey ?? null,
      position,
      now,
      f.syncId ?? db.uuid(),
    ).lastInsertRowid;
    saveFilterForward(db, Number(id), false, now, f.forwardPaused === true);
    return getFilter(db, id)!;
  });
}

/**
 * Plan 116: a saved filter's forward state (a new revision when its addresses changed or it was turned on); `paused`
 * (plan 321, an import's): stopped in the same transaction, as Stop does, so it never forwards before the person says.
 */
function saveFilterForward(db: Db, id: number, wasEnabled: boolean, now: number, paused = false): void {
  const row = db.get<{ forward_json: string | null; rule_json: string; enabled: number }>("SELECT forward_json, rule_json, enabled FROM filters WHERE id = ?", id);
  if (!row) return;
  const computed = nextFilterState(readRuleState(row.forward_json), JSON.parse(row.rule_json) as FilterRule, row.enabled === 1, wasEnabled, now);
  const next = computed && paused ? { ...computed, enabled: false } : computed;
  db.run("UPDATE filters SET forward_json = ? WHERE id = ?", next ? JSON.stringify(next) : null, id);
  if (next && paused) forwardRuleStopped(db, { kind: "filter", id }, now);
  filterForwardChanged(db, id, now);
}

export function deleteFilter(db: Db, id: number, expect?: FilterState): void {
  db.tx(() => {
    // plan 90: an automatic delete only takes what it made, unchanged (an edit meanwhile wins)
    const current = expect ? getFilter(db, id) : null;
    if (expect && current && !sameFilterState(filterState(current), expect)) throw new RpcError("CANCELLED", L("errors.filterChanged"));
    db.run("DELETE FROM filters WHERE id = ?", id);
    // plan 116: its forwards never go (a filter made later may get this id again)
    forwardRuleGone(db, { kind: "filter", id }, Date.now());
  });
}

export function learnedFilterKeys(db: Db): Set<string> {
  return new Set(
    db.all<{ learned_key: string }>("SELECT learned_key FROM filters WHERE learned_key IS NOT NULL").map((r) => r.learned_key),
  );
}

/** Records applications; returns only the message ids this filter had not been applied to yet. */
export function claimFilterApplications(db: Db, filterId: number, messageIds: readonly number[], now = Date.now()): number[] {
  const fresh: number[] = [];
  for (const id of messageIds) {
    const r = db.run("INSERT OR IGNORE INTO filter_applications (filter_id, message_id, applied_at) VALUES (?,?,?)", filterId, id, now);
    if (r.changes > 0) fresh.push(id);
  }
  if (fresh.length > 0) {
    db.run("UPDATE filters SET hits = hits + ?, last_applied_at = ? WHERE id = ?", fresh.length, now, filterId);
  }
  return fresh;
}

// ───────────────────────────── ops ─────────────────────────────


/**
 * Ops in the same group touch the same provider state. "read" and "star" set an
 * absolute value, so the newest intent supersedes older ones. "location" ops have
 * provider-specific side effects that don't fully overwrite each other (Gmail
 * archive doesn't clear SPAM), so they are never superseded: instead they run
 * strictly in order per message (see claimReadyOps).
 */
// plan 275 (code review #3): a category move too, so a retry in backoff never takes back the undo that came after it
const SUPERSEDABLE = new Set(["read", "star", "category"]);
const GROUP: Record<string, string> = {
  markRead: "read",
  markUnread: "read",
  star: "star",
  unstar: "star",
  archive: "location",
  trash: "location",
  spam: "location",
  notSpam: "location",
  moveToInbox: "location",
  // plan 127: in order with the archive and moveToInbox on the same messages
  moveToFolder: "location",
  leaveFolder: "location",
  // plan 259: an Outlook undo back to Archive, Sent or Drafts, after the action it takes back
  returnTo: "location",
  // plan 86, 275: a message's category (Gmail's tabs, Outlook's Focused Inbox), whichever way it goes
  toNoCategory: "category",
  toPrimary: "category",
  toPromotions: "category",
  toSocial: "category",
  toUpdates: "category",
  toForums: "category",
  toOther: "category",
};
export const MAX_OP_ATTEMPTS = 8;

/**
 * Persists a provider operation. Older *queued* ops of the same group lose the
 * overlapping messages (superseded), so a retry in backoff can never overwrite a
 * newer intent. The newest always goes, an exact opposite's too (plan 229: the
 * provider may not hold what this copy last saw, so nothing is cancelled out).
 */
export function enqueueOp(
  db: Db,
  op: { accountId: number; kind: string; target: { messageIds?: number[] } & Record<string, unknown>; payload?: unknown },
  now = Date.now(),
  intentVersion?: number,
  preparedPayloadJson?: string,
): string | null {
  const targetJson = JSON.stringify(op.target);
  const group = GROUP[op.kind];
  return db.tx(() => {
    const flagVersion = localFlagIntent(sqlFlags(db), op.accountId, op.target.messageIds ?? [], op.kind, intentVersion);
    if (group && SUPERSEDABLE.has(group) && op.target.messageIds?.length) {
      const mine = new Set(op.target.messageIds);
      const overlapping = db.all<{ id: string; target_json: string }>(
        `SELECT DISTINCT o.id, o.target_json FROM op_targets t JOIN ops o ON o.id = t.op_id
         WHERE t.grp = ? AND t.message_id IN (SELECT value FROM json_each(?)) AND o.account_id = ? AND o.state = 'queued'`,
        group,
        JSON.stringify(op.target.messageIds),
        op.accountId,
      );
      for (const older of overlapping) {
        const target = JSON.parse(older.target_json) as { messageIds?: number[] };
        const remaining = (target.messageIds ?? []).filter((m) => !mine.has(m));
        const old = getOp(db, older.id)!;
        const removed = (target.messageIds ?? []).filter((m) => mine.has(m));
        for (const messageId of removed) bindFlagTarget(sqlFlags(db), old, messageId, null);
        settleFlagEffects(sqlFlags(db), old, "removed", removed);
        if (remaining.length === 0) {
          db.run("DELETE FROM ops WHERE id = ?", older.id);
        } else {
          db.run("UPDATE ops SET target_json = ? WHERE id = ?", JSON.stringify({ ...target, messageIds: remaining }), older.id);
          db.run(`DELETE FROM op_targets WHERE op_id = ? AND message_id IN (SELECT value FROM json_each(?))`, older.id, JSON.stringify([...mine]));
        }
      }
    }
    const id = db.uuid();
    db.run(
      `INSERT INTO ops (id, seq, account_id, kind, target_json, payload_json, state, created_at, updated_at, next_attempt_at)
       VALUES (?, (SELECT coalesce(max(seq), 0) + 1 FROM ops), ?, ?, ?, ?, 'queued', ?, ?, 0)`,
      id,
      op.accountId,
      op.kind,
      targetJson,
      preparedPayloadJson ?? JSON.stringify(op.payload ?? {}),
      now,
      now,
    );
    // the op read once, not per target (plan 229, Codex code review: its targets' JSON was read again for each)
    const flagged = operationFlagFields(op.kind).length ? getOp(db, id)! : null;
    for (const messageId of new Set(op.target.messageIds ?? [])) {
      db.run("INSERT OR IGNORE INTO op_targets (op_id, message_id, grp) VALUES (?, ?, ?)", id, messageId, group ?? op.kind);
      if (flagged) bindFlagTarget(sqlFlags(db), flagged, messageId, flagVersion);
    }
    return id;
  });
}

/**
 * Claims ready ops (in seq order) and marks them running. A location op waits
 * while an older unsettled location op targets any of the same messages, so
 * archive/trash/spam effects always reach the provider in the order the user
 * made them, even across retries.
 */
/** a location op waits while an older unsettled location op targets any of its messages */
const NOT_BLOCKED = `NOT EXISTS (
           SELECT 1 FROM op_targets mine
           JOIN op_targets other ON other.message_id = mine.message_id AND other.grp = mine.grp
           JOIN ops o2 ON o2.id = other.op_id
           WHERE mine.op_id = ops.id AND mine.grp = 'location'
             AND o2.seq < ops.seq AND o2.state IN ('queued', 'running'))`;

// opAdmitter's rule (@terno/store), one clause per OAuth kind (plan 259): its accounts' ops wait on its own lanes only
const ADMITTED = `ops.account_id NOT IN (SELECT value FROM json_each(?))` + OAUTH_KINDS.map(() => ` AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = ops.account_id AND a.kind = ? AND
  (ops.kind != 'send' OR json_type(ops.target_json, '$.smtpSender') IS NULL) AND
  (? OR a.id IN (SELECT value FROM json_each(?)) OR (? AND a.id NOT IN (SELECT value FROM json_each(?))) OR (? AND ops.kind = 'send') OR (? AND ops.kind != 'send')))`).join("");
function admissionParams(admission?: OpAdmission): Param[] {
  const a = copyOpAdmission(admission);
  const blocked = JSON.stringify(a.blockedAccountIds), verified = JSON.stringify(a.verifiedAccountIds);
  return [JSON.stringify(a.pausedAccountIds ?? []), ...OAUTH_KINDS.flatMap((kind) => {
    const lanes = a.kinds[kind];
    return [kind, lanes?.all ? 1 : 0, blocked, lanes?.unverified ? 1 : 0, verified, lanes?.sends ? 1 : 0, lanes?.background ? 1 : 0];
  })];
}

export function claimReadyOps(db: Db, now = Date.now(), limit = 20, accountId?: number, admission?: OpAdmission): OpRow[] {
  if (!(limit > 0)) return [];
  // plan 570: read through ops_ready before opening a write tx (state IN matches the partial index)
  if (
    !db.get(
      `SELECT 1 FROM ops INDEXED BY ops_ready WHERE state IN ('queued', 'running') AND state = 'queued' AND next_attempt_at <= ?${accountId ? " AND account_id = ?" : ""} LIMIT 1`,
      now,
      ...(accountId ? [accountId] : []),
    )
  ) {
    return [];
  }
  return db.tx(() => {
    // keep the active claim on ops_seq / ops_account so ORDER BY seq LIMIT ? stops at `limit` without sorting a backlog
    const rows = db.all<OpRow>(
      `SELECT * FROM ops WHERE state = 'queued' AND next_attempt_at <= ?${accountId ? " AND account_id = ?" : ""}
         AND ${NOT_BLOCKED}${admission ? ` AND ${ADMITTED}` : ""}
       ORDER BY seq LIMIT ?`,
      now,
      ...(accountId ? [accountId] : []),
      ...(admission ? admissionParams(admission) : []),
      limit,
    );
    for (const r of rows) {
      db.run("UPDATE ops SET state = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ?", now, r.id);
      r.state = "running";
      r.attempts += 1;
    }
    return rows;
  });
}

export function completeOp(db: Db, id: string, now = Date.now()): void {
  const op = getOp(db, id);
  if (op && sqlFlags(db).clock(op.account_id) && operationFlagFields(op.kind).length) {
    if (op.state !== "running") return;
    settleFlagEffects(sqlFlags(db), op, "success");
  }
  db.run("UPDATE ops SET state = 'succeeded', last_error = NULL, updated_at = ? WHERE id = ?", now, id);
  db.run("DELETE FROM op_targets WHERE op_id = ?", id); // settled: no longer protects anything
}

/**
 * An op going back to the queue (retry, crash recovery) gives up the messages a
 * NEWER read/star op already covers; otherwise its retry would undo newer intent.
 * Returns false if nothing is left and the op was removed.
 */
function yieldToNewerOps(db: Db, id: string): boolean {
  const op = db.get<{ seq: number; account_id: number; kind: string; target_json: string }>("SELECT seq, account_id, kind, target_json FROM ops WHERE id = ?", id);
  const group = op ? GROUP[op.kind] : undefined;
  if (!op || !group || !SUPERSEDABLE.has(group)) return true;
  const covered = new Set(
    db
      .all<{ message_id: number }>(
        `SELECT DISTINCT t2.message_id FROM op_targets t1
         JOIN op_targets t2 ON t2.message_id = t1.message_id AND t2.grp = t1.grp
         JOIN ops o2 ON o2.id = t2.op_id
         WHERE t1.op_id = ? AND o2.seq > ? AND o2.account_id = ? AND o2.state != 'failed'`,
        id,
        op.seq,
        op.account_id,
      )
      .map((r) => r.message_id),
  );
  if (covered.size === 0) return true;
  const target = JSON.parse(op.target_json) as { messageIds?: number[] };
  const remaining = (target.messageIds ?? []).filter((m) => !covered.has(m));
  if (remaining.length === 0) {
    settleFlagEffects(sqlFlags(db), getOp(db, id)!, "removed");
    db.run("DELETE FROM ops WHERE id = ?", id);
    return false;
  }
  db.run("UPDATE ops SET target_json = ? WHERE id = ?", JSON.stringify({ ...target, messageIds: remaining }), id);
  settleFlagEffects(sqlFlags(db), getOp(db, id)!, "removed", [...covered]);
  db.run(`DELETE FROM op_targets WHERE op_id = ? AND message_id IN (SELECT value FROM json_each(?))`, id, JSON.stringify([...covered]));
  return true;
}

/**
 * Removes deleted messages from every unsettled op. Message rowids can be reused
 * by SQLite, so a stale target must never resolve to an unrelated new message.
 */
export function pruneOpTargets(db: Db, messageIds: readonly number[]): void {
  messageIds = messageIds.filter((id) => !db.get("SELECT 1 FROM imap_identity_holds WHERE message_id=?", id));
  if (messageIds.length === 0) return;
  const json = JSON.stringify(messageIds);
  for (const op of db.all<{ id: string; kind: string; target_json: string }>(
    `SELECT DISTINCT o.id, o.kind, o.target_json FROM op_targets t JOIN ops o ON o.id = t.op_id
     WHERE t.message_id IN (SELECT value FROM json_each(?)) AND o.state IN ('queued', 'running', 'unknown')`,
    json,
  )) {
    const gone = new Set(messageIds);
    const target = JSON.parse(op.target_json) as { messageIds?: number[] };
    const remaining = (target.messageIds ?? []).filter((m) => !gone.has(m));
    if (remaining.length === 0 && op.kind !== "send") db.run("DELETE FROM ops WHERE id = ?", op.id);
    else db.run("UPDATE ops SET target_json = ? WHERE id = ?", JSON.stringify({ ...target, messageIds: remaining }), op.id);
  }
  db.run("DELETE FROM op_targets WHERE message_id IN (SELECT value FROM json_each(?))", json);
}

/**
 * When the next op can be claimed: the earliest queued op that isn't waiting for the user or the
 * network and isn't blocked behind an older op on its messages (a blocked one becomes claimable
 * when its blocker settles, in the same worker pass; counting it would spin a zero-delay timer).
 */
export function nextOpAttemptAt(db: Db, admission?: OpAdmission): number | null {
  return db.get<{ t: number | null }>(`SELECT min(next_attempt_at) AS t FROM ops WHERE state = 'queued' AND next_attempt_at < ? AND ${NOT_BLOCKED}${admission ? ` AND ${ADMITTED}` : ""}`, AWAITING_HOME, ...(admission ? admissionParams(admission) : []))?.t ?? null;
}

/**
 * Retryable failure: exponential backoff (1s, 2s, 4s … capped at 5 min), then `failed`. Parked
 * (plan 20): the server couldn't be reached, so it waits for resumeNetworkOps instead of a timer;
 * during an outage the claim's attempt is given back (an outage never uses up a send).
 */
export function failOp(db: Db, id: string, error: string, retryable: boolean, now = Date.now(), park?: OpPark): OpState {
  const op = db.get<{ attempts: number; state: OpState; created_at: number }>("SELECT attempts, state, created_at FROM ops WHERE id = ?", id);
  if (!op) return "failed";
  if (op.state !== "running") return op.state;
  const attempts = park?.keepAttempt ? Math.max(op.attempts - 1, 0) : op.attempts;
  // a server that said "later" gets a day of retries (5 min apart once the backoff caps), not eight in two minutes
  const deferring = !!park && "deferred" in park && now - op.created_at < DEFERRED_RETRY_MS;
  const state: OpState = retryable && (park?.keepAttempt || op.attempts < MAX_OP_ATTEMPTS || deferring) ? "queued" : "failed";
  const delay = Math.min(1000 * 2 ** (op.attempts - 1), 300_000);
  db.run(
    "UPDATE ops SET state = ?, attempts = ?, last_error = ?, next_attempt_at = ?, updated_at = ? WHERE id = ?",
    state,
    attempts,
    error,
    park && state === "queued" && !("deferred" in park) ? ("retryAt" in park ? Math.max(now + delay, park.retryAt) : "identity" in park ? AWAITING_IDENTITY : AWAITING_NETWORK) : now + delay,
    now,
    id,
  );
  if (state === "failed") {
    settleFlagEffects(sqlFlags(db), getOp(db, id)!, "removed");
    db.run("DELETE FROM op_targets WHERE op_id = ?", id);
  }
  else if (!(park && "identity" in park) && !yieldToNewerOps(db, id)) return "succeeded"; // fully superseded: nothing left to do
  return state;
}

/** Waits for the user to sign in again: queued, the claim's attempt given back, never ready until resumeAuthOps. */
export function awaitAuthOp(db: Db, id: string, error: string, now: number): void {
  db.run("UPDATE ops SET state = 'queued', attempts = max(attempts - 1, 0), next_attempt_at = ?, last_error = ?, updated_at = ? WHERE id = ? AND state = 'running'", AWAITING_AUTH, error, now, id);
}

/** A claimed op that never reached its provider goes back exactly as it was (quit or update before it started). */
export function releaseOp(db: Db, id: string, now: number): void {
  db.run("UPDATE ops SET state = 'queued', attempts = max(attempts - 1, 0), updated_at = ? WHERE id = ? AND state = 'running'", now, id);
}

export function resumeAuthOps(db: Db, accountId: number, now: number): string[] {
  // plan 570: read through ops_ready before opening a write tx (state IN matches the partial index)
  if (!db.get("SELECT 1 FROM ops INDEXED BY ops_ready WHERE state IN ('queued', 'running') AND state = 'queued' AND next_attempt_at = ? AND account_id = ? LIMIT 1", AWAITING_AUTH, accountId)) {
    return [];
  }
  return db.tx(() =>
    db
      .all<{ id: string }>(
        "UPDATE ops INDEXED BY ops_ready SET next_attempt_at = 0, updated_at = ? WHERE state IN ('queued', 'running') AND state = 'queued' AND next_attempt_at = ? AND account_id = ? RETURNING id",
        now,
        AWAITING_AUTH,
        accountId,
      )
      .map((r) => r.id),
  );
}

/** Plan 321 §5: a forward's send this device may not make now waits for the home to confirm: the attempt given back. */
export function awaitHomeOp(db: Db, id: string, error: string, now: number): void {
  db.run("UPDATE ops SET state = 'queued', attempts = max(attempts - 1, 0), next_attempt_at = ?, last_error = ?, updated_at = ? WHERE id = ? AND state = 'running'", AWAITING_HOME, error, now, id);
}

/** …the home confirmed (one account's, or all with null): its parked forward sends are ready now. */
export function resumeHomeOps(db: Db, accountId: number | null, now: number): string[] {
  const accountClause = accountId === null ? "" : " AND account_id = ?";
  const accountArgs = accountId === null ? [] : [accountId];
  if (!db.get(`SELECT 1 FROM ops INDEXED BY ops_ready WHERE state IN ('queued', 'running') AND state = 'queued' AND next_attempt_at = ?${accountClause} LIMIT 1`, AWAITING_HOME, ...accountArgs)) {
    return [];
  }
  return db.tx(() =>
    db
      .all<{ id: string }>(
        `UPDATE ops INDEXED BY ops_ready SET next_attempt_at = 0, last_error = NULL, updated_at = ? WHERE state IN ('queued', 'running') AND state = 'queued' AND next_attempt_at = ?${accountClause} RETURNING id`,
        now,
        AWAITING_HOME,
        ...accountArgs,
      )
      .map((r) => r.id),
  );
}

/** The network is back (one account's, or all with null): parked ops are ready now. */
export function resumeNetworkOps(db: Db, accountId: number | null, now: number): string[] {
  const accountClause = accountId === null ? "" : " AND account_id = ?";
  const accountArgs = accountId === null ? [] : [accountId];
  if (!db.get(`SELECT 1 FROM ops INDEXED BY ops_ready WHERE state IN ('queued', 'running') AND state = 'queued' AND next_attempt_at = ?${accountClause} LIMIT 1`, AWAITING_NETWORK, ...accountArgs)) {
    return [];
  }
  return db.tx(() =>
    db
      .all<{ id: string }>(
        `UPDATE ops INDEXED BY ops_ready SET next_attempt_at = 0, updated_at = ? WHERE state IN ('queued', 'running') AND state = 'queued' AND next_attempt_at = ?${accountClause} RETURNING id`,
        now,
        AWAITING_NETWORK,
        ...accountArgs,
      )
      .map((r) => r.id),
  );
}

/** Ambiguous outcome (e.g. connection lost after SMTP DATA). Never retried automatically. */
export function markOpUnknown(db: Db, id: string, error: string, now = Date.now()): void {
  const op = getOp(db, id);
  if (op?.state === "running") settleFlagEffects(sqlFlags(db), op, "unknown");
  db.run("UPDATE ops SET state = 'unknown', last_error = ?, updated_at = ? WHERE id = ? AND state = 'running'", error, now, id);
}

/**
 * Startup recovery after a crash: a send that was running may have been
 * transmitted, so it becomes `unknown`; other ops are idempotent set-to-state
 * operations and are safely re-queued.
 */
export function recoverOps(db: Db, now = Date.now()): { requeued: number; unknown: number } {
  // plan 570: read through ops_ready before opening a write tx (state IN matches the partial index)
  if (!db.get("SELECT 1 FROM ops INDEXED BY ops_ready WHERE state IN ('queued', 'running') AND state = 'running' LIMIT 1")) {
    return { requeued: 0, unknown: 0 };
  }
  return db.tx(() => {
    const unknown = db.run(
      "UPDATE ops INDEXED BY ops_ready SET state = 'unknown', last_error = 'Interrupted while sending', updated_at = ? WHERE state IN ('queued', 'running') AND state = 'running' AND kind = 'send'",
      now,
    ).changes;
    const running = db.all<{ id: string }>("SELECT id FROM ops INDEXED BY ops_ready WHERE state IN ('queued', 'running') AND state = 'running'");
    const requeued = db.run("UPDATE ops INDEXED BY ops_ready SET state = 'queued', updated_at = ? WHERE state IN ('queued', 'running') AND state = 'running'", now).changes;
    for (const r of running) yieldToNewerOps(db, r.id);
    return { requeued, unknown };
  });
}

export function getOp(db: Db, id: string): OpRow | null {
  return db.get<OpRow>("SELECT * FROM ops WHERE id = ?", id) ?? null;
}

export function listRecentOps(db: Db, limit = 100): OpRow[] {
  return db.all<OpRow>(
    "SELECT * FROM ops WHERE state != 'succeeded' OR updated_at > ? ORDER BY seq DESC LIMIT ?",
    Date.now() - 3_600_000,
    limit,
  );
}

/**
 * Message ids that still have unsettled ops. Incoming sync must not overwrite
 * their flags with (older) provider state until the op settles.
 */
export function messagesWithPendingOps(db: Db, accountId: number): Set<number> {
  return new Set(
    db
      .all<{ message_id: number }>(
        `SELECT DISTINCT t.message_id FROM op_targets t JOIN ops o ON o.id = t.op_id
         WHERE o.account_id = ? AND o.state IN ('queued', 'running')`,
        accountId,
      )
      .map((r) => r.message_id),
  );
}

/** Only the current messages' unsettled effects, read in the caller's transaction. */
export function pendingFlagFields(db: Db, accountId: number, messageIds: readonly number[]): Map<number, Set<LocalFlagField>> {
  const out = new Map<number, Set<LocalFlagField>>();
  for (let i = 0; i < messageIds.length; i += 500) {
    const chunk = messageIds.slice(i, i + 500);
    for (const row of db.all<{ message_id: number; kind: string }>(
      `SELECT DISTINCT t.message_id, o.kind FROM op_targets t INDEXED BY op_targets_msg
       JOIN ops o ON o.id = t.op_id
       WHERE t.message_id IN (${placeholders(chunk.length)}) AND o.account_id = ? AND o.state IN ('queued', 'running')`,
      ...chunk,
      accountId,
    )) {
      const fields = operationFlagFields(row.kind);
      if (!fields.length) continue;
      let pending = out.get(row.message_id);
      if (!pending) out.set(row.message_id, (pending = new Set()));
      for (const field of fields) pending.add(field);
    }
  }
  return out;
}

// ───────────────────────────── user actions (learning) ─────────────────────────────

/** Logs explicit user actions on threads (never automated filter actions). */
export function recordUserActions(db: Db, threadIds: readonly number[], action: UserActionKind, now = Date.now()): void {
  for (const threadId of threadIds) {
    const m = db.get<{ from_email: string; from_domain: string; list_id: string | null }>(
      `SELECT from_email, from_domain, list_id FROM messages WHERE thread_id = ?
       ORDER BY is_sent ASC, date DESC LIMIT 1`,
      threadId,
    );
    if (!m) continue;
    db.run(
      "INSERT INTO user_actions (thread_id, action, from_email, from_domain, list_id, at) VALUES (?,?,?,?,?,?)",
      threadId,
      action,
      m.from_email,
      m.from_domain,
      m.list_id,
      now,
    );
  }
}

export function loadUserActions(db: Db, since: number) {
  // protective signals are read regardless of age (see core/learning)
  return db.all<{ action: UserActionKind; fromEmail: string; fromDomain: string; listId: string | null; at: number }>(
    `SELECT action, from_email AS fromEmail, from_domain AS fromDomain, list_id AS listId, at FROM user_actions
     WHERE at >= ? OR action IN ('star', 'reply', 'markImportant')`,
    since,
  );
}

// ───────────────────────────── settings & secrets ─────────────────────────────

export function getSetting<T>(db: Db, key: string, fallback: T): T {
  const r = db.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key = ?", key);
  return r ? (JSON.parse(r.value_json) as T) : fallback;
}

export function setSetting(db: Db, key: string, value: unknown): void {
  db.run("INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)", key, JSON.stringify(value));
}

export function putSecret(db: Db, name: string, blob: Uint8Array): void {
  db.run("INSERT OR REPLACE INTO secrets (name, blob) VALUES (?, ?)", name, blob);
}

export function secretNames(db: Db): string[] {
  return db.all<{ name: string }>("SELECT name FROM secrets ORDER BY name").map((r) => r.name);
}

export function getSecret(db: Db, name: string): Uint8Array | null {
  const r = db.get<{ blob: Uint8Array }>("SELECT blob FROM secrets WHERE name = ?", name);
  return r?.blob ?? null;
}

/** Plan 559: presence check without reading or copying the encrypted BLOB (`blob` is NOT NULL). */
export function hasSecret(db: Db, name: string): boolean {
  return db.get("SELECT 1 FROM secrets WHERE name = ?", name) !== undefined;
}

export function deleteSecret(db: Db, name: string): void {
  db.run("DELETE FROM secrets WHERE name = ?", name);
}

// ───────────────────────────── drafts ─────────────────────────────


/** A hand-off as a draft keeps it: checked and bounded (`parseHandoff`), else none. */
const draftHandoff = (h: import("@terno/core").Handoff | null): string | null => {
  const checked = h ? parseHandoff(h) : null;
  return checked ? JSON.stringify(checked) : null;
};

/** Plan 351: a draft's signature as stored: checked (`draftSignatureSchema`), else none (its account's default). */
const draftSignatureJson = (s: import("@terno/core").DraftSignature | null): string | null => {
  const checked = s ? draftSignatureSchema.safeParse(s) : null;
  return checked?.success ? JSON.stringify(checked.data) : null;
};

/** Plan 433: a draft's dismissed checks as stored: checked (`draftChecksSchema`), else none. */
const draftChecksJson = (c: import("@terno/core").DraftChecks | null): string | null => {
  const checked = c ? draftChecksSchema.safeParse(c) : null;
  return checked?.success && Object.keys(checked.data).length ? JSON.stringify(checked.data) : null;
};

/**
 * Saves a draft (see DraftInput): an insert starts at revision 1 in format 2;
 * an update bumps the revision, unless the stored one isn't the one the edit
 * was made on (another writer), in which case the edit becomes a new draft.
 * null: the draft no longer exists (sent or discarded).
 */
export function saveDraft(db: Db, d: DraftInput, now = Date.now()): DraftRow | null {
  const row = d.id !== undefined ? db.get<DraftRow>("SELECT * FROM drafts WHERE id = ?", d.id) : undefined;
  if (d.id !== undefined && (!row || (row.generation ?? "") !== (d.generation ?? ""))) return null;
  if (!getAccount(db, d.accountId)) throw new RpcError("NOT_FOUND", L("errors.accountGone"), { reason: "account" });
  const inReplyTo = d.inReplyToMessageId !== undefined ? d.inReplyToMessageId : (row?.in_reply_to_message_id ?? null);
  const previous = JSON.parse(row?.attachments_json ?? "[]") as import("@terno/core").AttachmentRef[];
  if (row && row.account_id !== d.accountId && (previous.length || d.attachments?.length)) throw assetError();
  let attachments: import("@terno/core").AttachmentRef[];
  try { attachments = validateAssets(sqlAssets(db), d.accountId, d.attachments ?? previous); }
  catch (error) {
    if (error instanceof RpcError && error.i18n?.key === "attachments.tooLarge") throw new RpcError("BAD_REQUEST", L("attachments.tooLarge"), { reason: "size" });
    throw new RpcError("BAD_REQUEST", L("attachments.unavailable"), { reason: "assets" });
  }
  const original = inReplyTo ? db.get<{ thread_id: number; account_id: number }>("SELECT thread_id, account_id FROM messages WHERE id = ?", inReplyTo) : undefined;
  const requestedThread = d.threadId !== undefined ? d.threadId : row ? row.thread_id : original?.thread_id ?? null;
  const forwardOf = d.forwardOfMessageId !== undefined ? d.forwardOfMessageId : (row?.forward_of_message_id ?? null);
  const exists = (id: number | null) => id === null || Boolean(db.get("SELECT 1 FROM messages WHERE id = ?", id));
  const retainedContext = row?.reply_context_json ? JSON.parse(row.reply_context_json) as import("@terno/core/rpc").ReplyContext : null;
  const reply = exists(inReplyTo) || (inReplyTo !== null && (retainedContext?.sourceId === inReplyTo || d.replyContext?.sourceId === inReplyTo)) ? inReplyTo : null;
  const forward = exists(forwardOf) ? forwardOf : null;
  const sourceMode = d.mode ?? row?.mode ?? (inReplyTo ? "reply" : "new");
  const source = sourceMode === "forward" ? (forward ? db.get<{ thread_id: number; account_id: number }>("SELECT thread_id, account_id FROM messages WHERE id = ?", forward) : undefined) : sourceMode === "new" ? undefined : original;
  const thread = requestedThread !== null ? db.get<{ id: number; account_id: number }>("SELECT id, account_id FROM threads WHERE id = ?", requestedThread) : undefined;
  const sourceThread = source?.thread_id === requestedThread ? thread : source ? db.get<{ id: number; account_id: number }>("SELECT id, account_id FROM threads WHERE id = ?", source.thread_id) : undefined;
  const threadId = requestedThread === null ? null : source ? (source.account_id === d.accountId && sourceThread?.account_id === d.accountId ? sourceThread.id : null) : thread?.account_id === d.accountId ? thread.id : null;
  const lost = !reply && !forward && (requestedThread !== threadId || !exists(inReplyTo) || !exists(forwardOf));
  const mode = lost ? "new" : d.mode ?? row?.mode ?? (inReplyTo ? "reply" : "new");
  const selected = mode === "forward" ? forward : mode === "new" ? null : reply;
  const selectedSource = selected ? db.get<{ thread_id: number; account_id: number }>("SELECT thread_id, account_id FROM messages WHERE id = ?", selected) : undefined;
  const selectedThread = selectedSource ? db.get<{ account_id: number }>("SELECT account_id FROM threads WHERE id = ?", selectedSource.thread_id) : undefined;
  const sameRevision = row && (d.baseRevision === undefined || d.baseRevision === row.revision);
  const priorSource = row?.mode === "forward" ? row.forward_of_message_id : row?.in_reply_to_message_id;
  const intent = d.showSourceContext ?? Boolean(sameRevision && row?.show_source_context === 1 && row.mode === mode && priorSource === selected);
  const showSourceContext = Boolean(intent && selectedSource && selectedThread && selectedSource.account_id === selectedThread.account_id);
  const unchangedReply = row && row.mode !== "new" && row.mode !== "forward" && mode !== "new" && mode !== "forward" && row.in_reply_to_message_id === reply;
  const newContext = Boolean(d.replyContext?.contextId && d.replyContext.contextId !== retainedContext?.contextId);
  const candidate = unchangedReply && ((sameRevision && !newContext) || d.replyContext === undefined) ? retainedContext : d.replyContext ?? null;
  if (candidate && (candidate.sourceId !== reply || (selectedSource && selectedSource.account_id !== candidate.sourceAccountId))) throw new RpcError("BAD_REQUEST", L("errors.replySourceGone"));
  const replyContext = mode === "reply" || mode === "replyAll" ? candidate : null;
  const values = {
    account_id: d.accountId,
    thread_id: threadId,
    mode,
    show_source_context: Number(showSourceContext),
    to_json: JSON.stringify(d.to),
    cc_json: JSON.stringify(d.cc),
    bcc_json: d.bcc !== undefined ? JSON.stringify(d.bcc) : (row?.bcc_json ?? "[]"),
    subject: d.subject,
    reply_context_json: replyContext ? JSON.stringify(replyContext) : null,
    subject_edited: d.subjectEdited !== undefined ? Number(d.subjectEdited) : (row?.subject_edited ?? 0),
    body_text: d.bodyText,
    body_html: d.bodyHtml ?? "",
    attachments_json: JSON.stringify(attachments),
    quoted_text: d.quotedText ?? row?.quoted_text ?? "",
    include_quote: d.includeQuote !== undefined ? Number(d.includeQuote) : (row?.include_quote ?? 0),
    in_reply_to_message_id: reply,
    forward_of_message_id: forward,
    ui_state: d.uiState ?? row?.ui_state ?? "open",
    // plan 210 (iteration 4): a hand-off rides only on a forward (a draft turned into a reply, or whose message went, drops it)
    handoff_json: mode !== "forward" ? null : d.handoff !== undefined ? draftHandoff(d.handoff) : (row?.handoff_json ?? null),
    send_as: d.sendAs !== undefined ? d.sendAs : row?.account_id === d.accountId ? row.send_as ?? null : null,
    signature_json: d.signature !== undefined ? draftSignatureJson(d.signature) : (row?.signature_json ?? null),
    checks_json: d.checks !== undefined ? draftChecksJson(d.checks) : (row?.checks_json ?? null),
    // plan 545: removed original forward parts (omitted preserves stored state on same forward; null marks legacy/unknown)
    forward_excluded_json:
      mode !== "forward"
        ? null
        : d.forwardExcluded !== undefined
          ? forwardExcludedJson(d.forwardExcluded)
          : row && row.mode === "forward" && row.forward_of_message_id === forward
            ? (row.forward_excluded_json ?? null)
            : null,
  };
  const cols = Object.keys(values);
  if (row && (d.baseRevision === undefined || d.baseRevision === row.revision)) {
    // plan 94: an edit to a scheduled draft (another window still had it open) wins: it is a draft again, in this
    // transaction (plan 371, Astra's review 6: a shared one's cancel is kept for the server with it)
    keepCancel(db, row.id);
    db.run("DELETE FROM scheduled_sends WHERE draft_id = ?", row.id);
    db.run(`UPDATE drafts SET ${cols.map((c) => `${c} = ?`).join(", ")}, revision = revision + 1, updated_at = ? WHERE id = ?`, ...(Object.values(values) as Param[]), now, row.id);
    linkAssets(sqlAssets(db), "draft", row.id, attachments);
    return projectDrafts(db, "WHERE d.id = ?", row.id, false)[0]!;
  }
  // new (or edited from a revision another writer replaced): its own draft, format 2
  db.run("UPDATE draft_counter SET last_id = MAX(last_id, (SELECT COALESCE(MAX(id), 0) FROM drafts)) + 1 WHERE id = 1");
  const id = db.get<{ last_id: number }>("SELECT last_id FROM draft_counter WHERE id = 1")!.last_id;
  db.run(
    `INSERT INTO drafts (id, generation, ${cols.join(", ")}, format, revision, updated_at) VALUES (?, ?, ${cols.map(() => "?").join(", ")}, 2, 1, ?)`,
    id, db.uuid(), ...(Object.values(values) as Param[]), now,
  );
  linkAssets(sqlAssets(db), "draft", id, attachments);
  return projectDrafts(db, "WHERE d.id = ?", id, false)[0]!;
}

/**
 * Every draft, newest first. A reply or forward whose conversation or
 * original message is gone comes back as a new message (threading ids
 * cleared): it keeps its recipients and text and can be sent.
 */
function projectDrafts(db: Db, where = "", id?: number, normalize = true): DraftRow[] {
  return db.all<DraftRow & { reply_exists: number | null; forward_exists: number | null }>(`SELECT d.*,
    r.id AS reply_exists, f.id AS forward_exists,
    CASE WHEN d.show_source_context = 1 AND d.mode != 'new' AND st.id IS NOT NULL AND sm.account_id = st.account_id THEN st.id ELSE NULL END AS presentation_thread_id
    FROM drafts d
    LEFT JOIN messages r ON r.id = d.in_reply_to_message_id
    LEFT JOIN messages f ON f.id = d.forward_of_message_id
    LEFT JOIN messages sm ON sm.id = CASE WHEN d.mode = 'forward' THEN d.forward_of_message_id WHEN d.mode IN ('reply', 'replyAll') THEN d.in_reply_to_message_id END
    LEFT JOIN threads st ON st.id = sm.thread_id
    ${where} ORDER BY d.updated_at DESC, d.id DESC`, ...(id === undefined ? [] : [id])).map((d) => {
    const active = d.mode === "forward" ? d.forward_exists : d.mode === "new" ? 1 : d.reply_exists;
    const lost = d.mode !== "new" && !active && (d.thread_id === null || (d.mode === "forward" ? d.forward_of_message_id : d.in_reply_to_message_id) !== null);
    const { reply_exists: _reply, forward_exists: _forward, ...draft } = d;
    return normalize && lost && !d.reply_context_json ? { ...draft, mode: "new" as const, thread_id: null, in_reply_to_message_id: null, forward_of_message_id: null, presentation_thread_id: null } : draft;
  });
}

const UNSCHEDULED_DRAFT = "NOT EXISTS (SELECT 1 FROM scheduled_sends s WHERE s.draft_id = d.id)";

export function listDrafts(db: Db, options?: { unscheduled?: boolean }): DraftRow[] {
  return projectDrafts(db, options?.unscheduled ? `WHERE ${UNSCHEDULED_DRAFT}` : "");
}

/** Plan 562: drafts on `threadId` after orphan normalization, newest first (uses `drafts_thread`). */
export function listDraftsForThread(db: Db, threadId: number, options?: { unscheduled?: boolean }): DraftRow[] {
  const where = options?.unscheduled ? `WHERE d.thread_id = ? AND ${UNSCHEDULED_DRAFT}` : "WHERE d.thread_id = ?";
  return projectDrafts(db, where, threadId).filter((d) => d.thread_id === threadId);
}

/** Message-IDs are stored as ingestion normalizes them: no <>, lower case. */
export const normalizeRfcId = (id: string): string => canonicalMessageId(id) ?? "";

export function messageRef(db: Db, messageId: number): string | null {
  return db.get<{ r: string | null }>("SELECT rfc_message_id AS r FROM messages WHERE id = ?", messageId)?.r ?? null;
}

export function messageSource(db: Db, messageId: number): { rfcMessageId: string | null; accountId: number } | null {
  const r = db.get<{ rfc_message_id: string | null; account_id: number }>("SELECT rfc_message_id, account_id FROM messages WHERE id = ?", messageId);
  return r ? { rfcMessageId: r.rfc_message_id, accountId: r.account_id } : null;
}

export function findMessageByRef(db: Db, accountId: number, rfcMessageId: string): { id: number; threadId: number } | null {
  const r = db.get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE account_id = ? AND rfc_message_id = ? ORDER BY id DESC LIMIT 1", accountId, normalizeRfcId(rfcMessageId));
  return r ? { id: r.id, threadId: r.thread_id } : null;
}

export function deleteDraft(db: Db, id: number, generation?: string, revision?: number): void {
  // plan 371 (Astra's review 6): a shared scheduled send going with its draft leaves its cancel for the server
  const doomed = generation === undefined || db.get("SELECT 1 AS x FROM drafts WHERE id = ? AND generation = ? AND (? IS NULL OR revision = ?)", id, generation, revision ?? null, revision ?? null);
  if (doomed) keepCancel(db, id);
  if (generation === undefined) { db.run("DELETE FROM drafts WHERE id = ?", id); return; }
  // plan 299: with a revision, only that revision (an agent's delete never takes a save made after it looked)
  const removed = revision === undefined ? db.run("DELETE FROM drafts WHERE id = ? AND generation = ?", id, generation) : db.run("DELETE FROM drafts WHERE id = ? AND generation = ? AND revision = ?", id, generation, revision);
  if (!removed.changes && db.get("SELECT 1 FROM drafts WHERE id = ?", id)) throw new RpcError("STALE", L("errors.draftGone"), { reason: revision === undefined ? "draftMissing" : "draftChanged" });
}

export function deferOp(db: Db, id: string, now: number, refundClaim: boolean): void {
  db.run("UPDATE ops SET state = 'queued', attempts = max(attempts - ?, 0), updated_at = ? WHERE id = ? AND state = 'running'", refundClaim ? 1 : 0, now, id);
}

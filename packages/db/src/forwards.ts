import {
  FORWARD_APPROVAL_MS,
  FORWARD_CAP,
  FORWARD_CAP_WINDOW_MS,
  FORWARD_DELAY_MS,
  FORWARD_ELIGIBLE_MS,
  FORWARD_FILTER_LAG_MS,
  FORWARD_HELD_MS,
  FORWARD_HISTORY_MS,
  FORWARD_MAX_AGE_MS,
  FORWARD_TAKEOVER_MS,
  forwardAddresses,
  forwardChunks,
  type Address,
  type CategoryForward,
  type FilterRule,
  type ForwardRuleKind,
  type ForwardRuleRef,
} from "@terno/core";
import { BACKLOG_PAGE, filedFor, filingsByThread, forwardAction, membershipForwards, nextCategoryState, readRuleState, receivedKey, ruleCurrent, withoutSend, type AddedBy, type ForwardBacklog, type ForwardFiling, type ForwardClaim, type ForwardFloor, type ForwardHold, type ForwardRow, type ForwardRowState, type ForwardRuleState } from "@terno/store";
import type { Db } from "./sqlite";

/** Plan 116's forwards on SQLite (v44): see packages/store/src/forwards.ts. */

interface Raw {
  id: number;
  message_id: number;
  thread_id: number;
  account_id: number;
  rule_kind: ForwardRuleKind;
  rule_id: number;
  rev: number;
  to_json: string;
  state: ForwardRowState;
  due_at: number;
  files_until: number | null;
  files_missing: number;
  op_ids_json: string;
  reason: string | null;
  created_at: number;
  claimed_at: number | null;
  at: number;
}

const toRow = (r: Raw): ForwardRow => ({
  id: r.id,
  messageId: r.message_id,
  threadId: r.thread_id,
  accountId: r.account_id,
  ruleKind: r.rule_kind,
  ruleId: r.rule_id,
  rev: r.rev,
  to: JSON.parse(r.to_json) as Address[],
  state: r.state,
  dueAt: r.due_at,
  filesUntil: r.files_until,
  filesMissing: r.files_missing === 1,
  opIds: JSON.parse(r.op_ids_json) as (string | null)[],
  reason: r.reason,
  createdAt: r.created_at,
  claimedAt: r.claimed_at,
  at: r.at,
});

const ids = (list: readonly number[]) => JSON.stringify(list);

/** a forward with its message's thread now (a merge moves the message; the row keeps the thread it was made in) */
const ROW = `SELECT f.id, f.message_id, coalesce((SELECT m.thread_id FROM messages m WHERE m.id = f.message_id), f.thread_id) AS thread_id, f.account_id, f.rule_kind, f.rule_id,
  f.rev, f.to_json, f.state, f.due_at, f.files_until, f.files_missing, f.op_ids_json, f.reason, f.created_at, f.claimed_at, f.at FROM forwards f`;

interface Rule {
  ref: ForwardRuleRef;
  state: ForwardRuleState;
  to: Address[];
  /** a filter's own switch */
  filterEnabled: boolean;
}

function categoryRule(db: Db, id: number): Rule | null {
  const r = db.get<{ forward_json: string | null }>("SELECT forward_json FROM categories WHERE id = ?", id);
  const state = readRuleState(r?.forward_json);
  return state ? { ref: { kind: "category", id }, state, to: state.addresses ?? [], filterEnabled: true } : null;
}

function filterRule(db: Db, id: number): Rule | null {
  const r = db.get<{ forward_json: string | null; rule_json: string; enabled: number }>("SELECT forward_json, rule_json, enabled FROM filters WHERE id = ?", id);
  const state = readRuleState(r?.forward_json);
  const action = r ? forwardAction(JSON.parse(r.rule_json) as FilterRule) : null;
  return state && action ? { ref: { kind: "filter", id }, state, to: forwardAddresses(action.to), filterEnabled: r!.enabled === 1 } : null;
}

const ruleOf = (db: Db, ref: ForwardRuleRef) => (ref.kind === "category" ? categoryRule(db, ref.id) : filterRule(db, ref.id));

/** The rules that forward now (a handful: categories and filters with a trigger). */
function liveRules(db: Db): Rule[] {
  const out: Rule[] = [];
  for (const r of db.all<{ id: number }>("SELECT id FROM categories WHERE forward_json IS NOT NULL")) {
    const rule = categoryRule(db, r.id);
    if (rule?.state.enabled) out.push(rule);
  }
  for (const r of db.all<{ id: number }>("SELECT id FROM filters WHERE forward_json IS NOT NULL AND enabled = 1")) {
    const rule = filterRule(db, r.id);
    if (rule?.state.enabled) out.push(rule);
  }
  return out;
}

export function forwardsActive(db: Db): boolean {
  return liveRules(db).length > 0;
}

/** Cancels a rule's waiting and held forwards (it changed, or was turned off). */
function cancelRule(db: Db, ref: ForwardRuleRef, reason: string, now: number): number {
  const cancelled = db.all<{ id: number }>("SELECT id FROM forwards WHERE rule_kind = ? AND rule_id = ? AND state IN ('waiting', 'held')", ref.kind, ref.id);
  for (const r of cancelled) settle(db, r.id, "cancelled", reason, now);
  return cancelled.length;
}

/** Settles a forward that never went: its claims (recipients it owns) go with it. */
function settle(db: Db, id: number, state: "cancelled" | "failed", reason: string | null, now: number): void {
  db.run("UPDATE forwards SET state = ?, reason = ?, at = ? WHERE id = ?", state, reason, now, id);
  db.run("DELETE FROM forward_recipients WHERE forward_id = ?", id);
}

export function setCategoryForward(db: Db, categoryId: number, forward: CategoryForward | null, now: number): { changed: boolean } | null {
  return db.tx(() => {
    const row = db.get<{ forward_json: string | null }>("SELECT forward_json FROM categories WHERE id = ?", categoryId);
    if (!row) return null;
    const prev = readRuleState(row.forward_json);
    const next = nextCategoryState(prev, forward, now);
    db.run("UPDATE categories SET forward_json = ? WHERE id = ?", next ? JSON.stringify(next) : null, categoryId);
    const changed = !next || !next.enabled || next.rev !== prev?.rev;
    if (prev && changed) cancelRule(db, { kind: "category", id: categoryId }, "forward.reason.ruleChanged", now);
    return { changed };
  });
}

/** A filter was saved or deleted: its forwards made under another revision stop waiting. */
export function filterForwardChanged(db: Db, filterId: number, now: number): void {
  const rule = filterRule(db, filterId);
  for (const r of db.all<{ id: number; rev: number }>("SELECT id, rev FROM forwards WHERE rule_kind = 'filter' AND rule_id = ? AND state IN ('waiting', 'held')", filterId)) {
    if (!rule || !ruleCurrent(rule.state, r.rev, rule.filterEnabled)) settle(db, r.id, "cancelled", "forward.reason.ruleChanged", now);
  }
}

/**
 * Ingest's part (in its transaction): live mail it inserted that may be forwarded, each mark with the mail server's
 * receive time when the provider said it (`received`, plan 321 §5: receivedTimes of the batch).
 */
export function markEligible(db: Db, messageIds: readonly number[], now: number, received: ReadonlyMap<string, number> = new Map()): void {
  if (!messageIds.length) return;
  const marks = db.all<{ id: number; account_id: number; provider_msg_id: string | null }>(
    `SELECT m.id, m.account_id, m.provider_msg_id FROM messages m
     WHERE m.id IN (SELECT value FROM json_each(?)) AND m.is_sent = 0 AND m.is_draft = 0 AND m.date >= ?
       AND lower(m.from_email) NOT IN (SELECT lower(email) FROM accounts)
       AND NOT EXISTS (SELECT 1 FROM correspondents c WHERE c.email = lower(m.from_email) AND c.own = 1)`,
    ids(messageIds),
    now - FORWARD_MAX_AGE_MS,
  );
  for (const m of marks) {
    db.run("INSERT OR IGNORE INTO forward_eligible (message_id, arrived_at, received_at) VALUES (?, ?, ?)", m.id, now, m.provider_msg_id === null ? null : (received.get(receivedKey(m.account_id, m.provider_msg_id)) ?? null));
  }
}

interface Eligible {
  message_id: number;
  arrived_at: number;
  /** the server's receive time, else the mark's own */
  received: number;
  thread_id: number;
  account_id: number;
}

/** a forward made now for a mark and a rule, waiting its 10 s */
function insertForward(db: Db, e: Pick<Eligible, "message_id" | "thread_id" | "account_id">, rule: Rule, now: number): ForwardRow {
  const to = JSON.stringify(rule.to);
  const id = Number(db.run(
    `INSERT INTO forwards (message_id, thread_id, account_id, rule_kind, rule_id, rev, to_json, state, due_at, op_ids_json, created_at, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', ?, '[]', ?, ?)`,
    e.message_id, e.thread_id, e.account_id, rule.ref.kind, rule.ref.id, rule.state.rev, to, now + FORWARD_DELAY_MS, now, now,
  ).lastInsertRowid);
  // the row as written (its message's thread is `e`'s): no read back, a backlog's page plans hundreds
  return toRow({ id, message_id: e.message_id, thread_id: e.thread_id, account_id: e.account_id, rule_kind: rule.ref.kind, rule_id: rule.ref.id, rev: rule.state.rev, to_json: to, state: "waiting", due_at: now + FORWARD_DELAY_MS, files_until: null, files_missing: 0, op_ids_json: "[]", reason: null, created_at: now, claimed_at: null, at: now });
}

const ruleKey = (r: ForwardRuleRef & { accountId: number }) => `${r.kind}:${r.id}:${r.accountId}`;

export function planForwards(db: Db, p: { messageIds?: readonly number[]; threadIds?: readonly number[]; filed?: readonly ForwardFiling[]; agentFiles: boolean; now: number; skipAccounts?: readonly number[]; skipRules?: readonly (ForwardRuleRef & { accountId: number })[]; floors?: readonly ForwardFloor[] }): ForwardRow[] {
  return db.tx(() => {
    const rules = liveRules(db);
    if (!rules.length) return [];
    const floor = p.now - FORWARD_ELIGIBLE_MS;
    const eligible: Eligible[] = [];
    const base = "SELECT e.message_id, e.arrived_at, coalesce(e.received_at, e.arrived_at) AS received, m.thread_id, m.account_id FROM forward_eligible e JOIN messages m ON m.id = e.message_id WHERE e.arrived_at >= ? AND m.is_trash = 0 AND m.is_spam = 0";
    if (p.messageIds?.length) eligible.push(...db.all<Eligible>(`${base} AND e.message_id IN (SELECT value FROM json_each(?))`, floor, ids(p.messageIds)));
    if (p.threadIds?.length) eligible.push(...db.all<Eligible>(`${base} AND m.thread_id IN (SELECT value FROM json_each(?))`, floor, ids(p.threadIds)));
    if (!eligible.length) return [];
    const filed = filingsByThread(p.filed);
    const skip = new Set(p.skipAccounts ?? []);
    const unapproved = new Set((p.skipRules ?? []).map(ruleKey));
    const floors = new Map((p.floors ?? []).map((f) => [f.accountId, f.after]));
    const made: ForwardRow[] = [];
    const seen = new Set<number>();
    for (const e of eligible) {
      if (seen.has(e.message_id) || skip.has(e.account_id)) continue;
      seen.add(e.message_id);
      const below = e.received <= (floors.get(e.account_id) ?? -Infinity);
      for (const rule of rules) {
        // filed by hand into this category (only those the filing added: A3)
        const byHand = filedFor(filed, e.thread_id, rule.ref);
        // below a floor only a person's own filing of the conversation into that category counts (theirs, whenever)
        if ((below && !byHand) || e.arrived_at < rule.state.since || unapproved.has(`${rule.ref.kind}:${rule.ref.id}:${e.account_id}`)) continue;
        if (rule.ref.kind === "category") {
          const m = db.get<{ added_by: AddedBy; added_at: number }>("SELECT added_by, added_at FROM thread_categories WHERE thread_id = ? AND category_id = ?", e.thread_id, rule.ref.id);
          if (!m || !membershipForwards({ addedBy: m.added_by, addedAt: m.added_at }, e.arrived_at, { filed: byHand, agentFiles: p.agentFiles })) continue;
        } else if (!db.get("SELECT 1 FROM filter_applications WHERE filter_id = ? AND message_id = ? AND applied_at <= ?", rule.ref.id, e.message_id, e.arrived_at + FORWARD_FILTER_LAG_MS)) continue;
        const existing = db.get<Raw>("SELECT * FROM forwards WHERE message_id = ? AND rule_kind = ? AND rule_id = ?", e.message_id, rule.ref.kind, rule.ref.id);
        // a forward Terno cancelled because the mail left the category goes again when the user files it back by hand
        if (existing && !(existing.state === "cancelled" && existing.reason === "forward.reason.left" && byHand)) continue;
        if (existing) db.run("DELETE FROM forwards WHERE id = ?", existing.id);
        made.push(insertForward(db, e, rule, p.now));
      }
    }
    return made;
  });
}

/** Plan 321 §5, a take-over's backlog (see the store's `backlog`): by receive time, past plan 116's live-only gates. */
export function forwardBacklog(db: Db, p: { accountId: number; from: number; to: number; filedAfter?: number; now: number; skipRules?: readonly (ForwardRuleRef & { accountId: number })[]; plan: boolean; after?: number; limit?: number }): ForwardBacklog {
  return db.tx(() => {
    const out: ForwardBacklog = { messages: 0, first: null, last: null, made: [], next: null };
    const rules = liveRules(db);
    if (!rules.length || p.to <= p.from) return out;
    const unapproved = new Set((p.skipRules ?? []).map(ruleKey));
    // one page of marks by the primary key (A15: a bounded transaction however many marks there are), read whole with
    // their message's row; what isn't the account's, its range or is in Trash or Spam is passed over here
    const limit = Math.max(1, p.limit ?? BACKLOG_PAGE);
    const page = db.all<Omit<Eligible, "arrived_at"> & { is_trash: number; is_spam: number }>(
      `SELECT e.message_id, coalesce(e.received_at, e.arrived_at) AS received, m.thread_id, m.account_id, m.is_trash, m.is_spam
       FROM forward_eligible e JOIN messages m ON m.id = e.message_id WHERE e.message_id > ? ORDER BY e.message_id LIMIT ?`,
      p.after ?? 0, limit,
    );
    if (page.length === limit) out.next = page[page.length - 1]!.message_id;
    const from = Math.max(p.from, p.now - FORWARD_MAX_AGE_MS);
    const marks = page.filter((e) => e.account_id === p.accountId && !e.is_trash && !e.is_spam && e.received >= from && e.received < p.to).sort((a, b) => a.received - b.received || a.message_id - b.message_id);
    for (const e of marks) {
      let counted = false;
      for (const rule of rules) {
        if (e.received < rule.state.since || unapproved.has(ruleKey({ ...rule.ref, accountId: e.account_id }))) continue;
        if (rule.ref.kind === "category") {
          const m = db.get<{ added_at: number }>("SELECT added_at FROM thread_categories WHERE thread_id = ? AND category_id = ?", e.thread_id, rule.ref.id);
          if (!m || (p.filedAfter !== undefined && m.added_at <= p.filedAfter)) continue;
        } else if (p.filedAfter !== undefined || !db.get("SELECT 1 FROM filter_applications WHERE filter_id = ? AND message_id = ?", rule.ref.id, e.message_id)) continue;
        if (db.get("SELECT 1 FROM forwards WHERE message_id = ? AND rule_kind = ? AND rule_id = ?", e.message_id, rule.ref.kind, rule.ref.id)) continue;
        counted = true;
        if (p.plan) out.made.push(insertForward(db, e, rule, p.now));
      }
      if (!counted) continue;
      out.messages++;
      out.first ??= e.received;
      out.last = e.received;
    }
    return out;
  });
}

/** Plan 321 §5: the latest receive time of the account's marks (a planned move's hand-over point) */
export function markedThrough(db: Db, accountId: number): number | null {
  return db.get<{ at: number | null }>("SELECT MAX(coalesce(e.received_at, e.arrived_at)) AS at FROM forward_eligible e JOIN messages m ON m.id = e.message_id WHERE m.account_id = ?", accountId)?.at ?? null;
}

/** Plan 321's final review (A2): the latest receive time of the account's marks with a forward that went or was decided */
export function settledThrough(db: Db, accountId: number): number | null {
  return db.get<{ at: number | null }>(
    `SELECT MAX(coalesce(e.received_at, e.arrived_at)) AS at FROM forwards f JOIN forward_eligible e ON e.message_id = f.message_id
     WHERE f.account_id = ? AND (f.state IN ('cancelled', 'failed') OR (f.state IN ('sending', 'queued') AND EXISTS (
       SELECT 1 FROM json_each(f.op_ids_json) j WHERE j.value IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ops o WHERE o.id = j.value AND o.state IN ('queued', 'running')))))`,
    accountId,
  )?.at ?? null;
}

/** Plan 321 §5: the newest mark's message id (0: none), a planned move's boundary */
export function lastMark(db: Db): number {
  return db.get<{ id: number | null }>("SELECT MAX(message_id) AS id FROM forward_eligible")?.id ?? 0;
}

export function eligiblePage(db: Db, now: number, after: number, limit: number): number[] {
  return db.all<{ message_id: number }>("SELECT message_id FROM forward_eligible WHERE message_id > ? AND arrived_at >= ? ORDER BY message_id LIMIT ?", after, now - FORWARD_ELIGIBLE_MS, limit).map((r) => r.message_id);
}

export function getForward(db: Db, id: number): ForwardRow | null {
  const r = db.get<Raw>(`${ROW} WHERE f.id = ?`, id);
  return r ? toRow(r) : null;
}

export function listForwards(db: Db, limit: number): ForwardRow[] {
  const open = db.all<Raw>(`${ROW} WHERE f.state IN ('waiting', 'held', 'sending', 'queued') ORDER BY f.id DESC LIMIT ?`, limit);
  const settled = db.all<Raw>(`${ROW} WHERE f.state IN ('cancelled', 'failed') ORDER BY f.at DESC, f.id DESC LIMIT ?`, Math.max(0, limit - open.length));
  return [...open, ...settled].map(toRow);
}

/** Forwards a rule made in the cap's window (claimed: on their way or gone). */
const madeLately = (db: Db, ref: ForwardRuleRef, now: number) =>
  db.get<{ n: number }>("SELECT COUNT(*) AS n FROM forwards WHERE rule_kind = ? AND rule_id = ? AND claimed_at >= ?", ref.kind, ref.id, now - FORWARD_CAP_WINDOW_MS)!.n;

export function forwardHolds(db: Db, now: number): ForwardHold[] {
  return db.all<{ rule_kind: ForwardRuleKind; rule_id: number; held: number }>("SELECT rule_kind, rule_id, COUNT(*) AS held FROM forwards WHERE state = 'held' GROUP BY rule_kind, rule_id").map((r) => {
    const rule: ForwardRuleRef = { kind: r.rule_kind, id: r.rule_id };
    return { rule, held: r.held, count: madeLately(db, rule, now) };
  });
}

export function forwardWork(db: Db, now: number, limit: number, after?: { dueAt: number; id: number }): ForwardRow[] {
  const from = after ? " AND (f.due_at > ? OR (f.due_at = ? AND f.id > ?))" : "";
  return db.all<Raw>(`${ROW} WHERE ((f.state = 'waiting' AND f.due_at <= ?) OR f.state = 'sending')${from} ORDER BY f.due_at, f.id LIMIT ?`, now, ...(after ? [after.dueAt, after.dueAt, after.id] : []), limit).map(toRow);
}

export function waitingCount(db: Db): number {
  return db.get<{ n: number }>("SELECT COUNT(*) AS n FROM forwards WHERE state = 'waiting'")!.n;
}

export function cancelWaiting(db: Db, upTo: number, now: number): number {
  return db.tx(() => {
    const rows = db.all<{ id: number }>("SELECT id FROM forwards WHERE state = 'waiting' AND id <= ?", upTo);
    for (const r of rows) settle(db, r.id, "cancelled", null, now);
    return rows.length;
  });
}

export function filesReady(db: Db, p: { messageIds?: readonly number[]; threadIds?: readonly number[] }, now: number): number {
  const where = [p.messageIds?.length ? "message_id IN (SELECT value FROM json_each(?))" : null, p.threadIds?.length ? "message_id IN (SELECT id FROM messages WHERE thread_id IN (SELECT value FROM json_each(?)))" : null].filter(Boolean);
  if (!where.length) return 0;
  const params = [...(p.messageIds?.length ? [ids(p.messageIds)] : []), ...(p.threadIds?.length ? [ids(p.threadIds)] : [])];
  return Number(db.run(`UPDATE forwards SET due_at = ?, at = ? WHERE state = 'waiting' AND files_until IS NOT NULL AND due_at > ? AND (${where.join(" OR ")})`, now, now, now, ...params).changes);
}

export function nextForwardDue(db: Db, skipAccounts: readonly number[] = []): number | null {
  const due = db.get<{ due: number | null }>(`SELECT MIN(due_at) AS due FROM forwards WHERE state = 'waiting'${skipAccounts.length ? " AND account_id NOT IN (SELECT value FROM json_each(?))" : ""}`, ...(skipAccounts.length ? [ids(skipAccounts)] : []))?.due ?? null;
  const held = db.get<{ at: number | null }>("SELECT MIN(at) AS at FROM forwards WHERE state = 'held'")?.at ?? null;
  const expiry = held === null ? null : held + FORWARD_HELD_MS;
  return due === null ? expiry : expiry === null ? due : Math.min(due, expiry);
}

/** a rule saved stopped (plan 321, an import's), in its save's transaction: what it waits or holds is cancelled, as Stop does */
export function forwardRuleStopped(db: Db, ref: ForwardRuleRef, now: number): number {
  return cancelRule(db, ref, "forward.reason.stopped", now);
}

export function forwardRuleGone(db: Db, ref: ForwardRuleRef, now: number): number {
  return db.tx(() => cancelRule(db, ref, "forward.reason.ruleChanged", now));
}

export function cancelForwards(db: Db, list: readonly number[], now: number): ForwardRow[] {
  return db.tx(() => {
    const out: ForwardRow[] = [];
    for (const id of new Set(list)) {
      const r = db.get<{ state: ForwardRowState }>("SELECT state FROM forwards WHERE id = ?", id);
      if (r?.state !== "waiting" && r?.state !== "held") continue;
      settle(db, id, "cancelled", null, now);
      out.push(getForward(db, id)!);
    }
    return out;
  });
}

export function claimForward(db: Db, id: number, now: number, o: { filesMissing: boolean; own: readonly string[] }): ForwardClaim {
  return db.tx((): ForwardClaim => {
    const raw = db.get<Raw>(`${ROW} WHERE f.id = ?`, id);
    if (!raw || raw.state !== "waiting" || raw.due_at > now) return { kind: "none" };
    const cancel = (reason: string): ForwardClaim => {
      settle(db, id, "cancelled", reason, now);
      return { kind: "cancelled", row: getForward(db, id)! };
    };
    const ref: ForwardRuleRef = { kind: raw.rule_kind, id: raw.rule_id };
    const rule = ruleOf(db, ref);
    if (!rule || !ruleCurrent(rule.state, raw.rev, rule.filterEnabled)) return cancel("forward.reason.ruleChanged");
    const m = db.get<{ is_trash: number; is_spam: number; thread_id: number; from_email: string }>("SELECT is_trash, is_spam, thread_id, from_email FROM messages WHERE id = ?", raw.message_id);
    if (!m) return cancel("forward.reason.gone");
    if (m.is_trash || m.is_spam) return cancel("forward.reason.trash");
    if (ref.kind === "category" && !db.get("SELECT 1 FROM thread_categories WHERE thread_id = ? AND category_id = ?", m.thread_id, ref.id)) return cancel("forward.reason.left");
    // a filter edited since: what it was applied to was forgotten (another definition, the same revision of addresses)
    if (ref.kind === "filter" && !db.get("SELECT 1 FROM filter_applications WHERE filter_id = ? AND message_id = ?", ref.id, raw.message_id)) return cancel("forward.reason.ruleChanged");
    if (rule.state.approvedUntil < now && madeLately(db, ref, now) >= FORWARD_CAP) {
      db.run("UPDATE forwards SET state = 'held', at = ? WHERE id = ?", now, id);
      return { kind: "held", row: getForward(db, id)! };
    }
    // never to the sender, nor to myself; an address another forward of this message owns is that one's
    const skip = new Set([m.from_email.toLowerCase(), ...o.own.map((e) => e.toLowerCase())]);
    const to: Address[] = [];
    for (const a of forwardAddresses(JSON.parse(raw.to_json) as Address[])) {
      const address = a.email.toLowerCase();
      if (skip.has(address)) continue;
      const owner = db.get<{ forward_id: number }>("SELECT forward_id FROM forward_recipients WHERE message_id = ? AND address = ?", raw.message_id, address);
      if (owner && owner.forward_id !== id) continue;
      if (!owner) db.run("INSERT INTO forward_recipients (message_id, address, forward_id) VALUES (?, ?, ?)", raw.message_id, address, id);
      to.push(a);
    }
    if (!to.length) return cancel("forward.reason.alreadySent");
    const chunks = forwardChunks(to);
    db.run(
      "UPDATE forwards SET state = 'sending', to_json = ?, op_ids_json = ?, files_missing = ?, claimed_at = coalesce(claimed_at, ?), reason = NULL, at = ? WHERE id = ?",
      JSON.stringify(to), JSON.stringify(chunks.map(() => null)), o.filesMissing ? 1 : 0, now, now, id,
    );
    return { kind: "go", row: getForward(db, id)!, chunks, filesMissing: o.filesMissing };
  });
}

export function waitForFiles(db: Db, id: number, until: number, now: number): boolean {
  return db.run("UPDATE forwards SET due_at = ?, files_until = ?, at = ? WHERE id = ? AND state = 'waiting'", until, until, now, id).changes > 0;
}

/** queueSend's fence (in its transaction): this send of a claimed forward isn't queued yet. */
export function forwardSendOpen(db: Db, f: { id: number; chunk: number }): boolean {
  const r = db.get<{ state: ForwardRowState; op_ids_json: string }>("SELECT state, op_ids_json FROM forwards WHERE id = ?", f.id);
  if (r?.state !== "sending") return false;
  const ops = JSON.parse(r.op_ids_json) as (string | null)[];
  return f.chunk >= 0 && f.chunk < ops.length && ops[f.chunk] === null;
}

/** queueSend's link (in its transaction): the send is queued; every send queued, the forward is too. */
export function linkForwardSend(db: Db, f: { id: number; chunk: number }, opId: string, now: number): void {
  const r = db.get<{ op_ids_json: string }>("SELECT op_ids_json FROM forwards WHERE id = ?", f.id)!;
  const ops = JSON.parse(r.op_ids_json) as (string | null)[];
  ops[f.chunk] = opId;
  db.run("UPDATE forwards SET op_ids_json = ?, state = ?, at = ? WHERE id = ?", JSON.stringify(ops), ops.every(Boolean) ? "queued" : "sending", now, f.id);
}

export function failForward(db: Db, id: number, reason: string, now: number): void {
  db.tx(() => {
    const r = db.get<{ state: ForwardRowState; op_ids_json: string }>("SELECT state, op_ids_json FROM forwards WHERE id = ?", id);
    if (r?.state !== "sending") return;
    const ops = JSON.parse(r.op_ids_json) as (string | null)[];
    // a send already queued goes on (its op says how it went); the ones that can't go stay null: partly sent
    if (ops.some(Boolean)) {
      db.run("UPDATE forwards SET state = 'queued', reason = ?, at = ? WHERE id = ?", reason, now, id);
      return;
    }
    settle(db, id, "failed", reason, now);
  });
}

export function retryForward(db: Db, id: number, now: number, failedOps: readonly string[]): ForwardRow | null {
  return db.tx(() => {
    const r = db.get<Raw>(`${ROW} WHERE f.id = ?`, id);
    if (!r) return null;
    const ops = JSON.parse(r.op_ids_json) as (string | null)[];
    const failed = new Set(failedOps);
    // only when nothing could have gone: never a send that was accepted or whose outcome is unknown
    const retryable = r.state === "failed" || (r.state === "queued" && ops.length > 0 && ops.every((op) => op === null || failed.has(op)));
    if (!retryable) return null;
    db.run("UPDATE forwards SET state = 'waiting', due_at = ?, files_until = NULL, op_ids_json = '[]', reason = NULL, at = ? WHERE id = ?", now, now, id);
    return getForward(db, id);
  });
}

function setRuleState(db: Db, ref: ForwardRuleRef, patch: Partial<ForwardRuleState>): boolean {
  const table = ref.kind === "category" ? "categories" : "filters";
  const row = db.get<{ forward_json: string | null }>(`SELECT forward_json FROM ${table} WHERE id = ?`, ref.id);
  const state = readRuleState(row?.forward_json);
  if (!state) return false;
  db.run(`UPDATE ${table} SET forward_json = ? WHERE id = ?`, JSON.stringify({ ...state, ...patch }), ref.id);
  return true;
}

export function approveRule(db: Db, ref: ForwardRuleRef, now: number): number {
  return db.tx(() => {
    if (!setRuleState(db, ref, { approvedUntil: now + FORWARD_APPROVAL_MS })) return 0;
    return Number(db.run("UPDATE forwards SET state = 'waiting', due_at = ?, at = ? WHERE rule_kind = ? AND rule_id = ? AND state = 'held'", now + FORWARD_DELAY_MS, now, ref.kind, ref.id).changes);
  });
}

export function stopRule(db: Db, ref: ForwardRuleRef, now: number): number {
  return db.tx(() => {
    setRuleState(db, ref, { enabled: false });
    return cancelRule(db, ref, "forward.reason.stopped", now);
  });
}

export function pruneForwards(db: Db, now: number, keepAccounts: readonly number[] = []): { cancelled: number } {
  return db.tx(() => {
    // plan 321 §5: an account with a synced forward keeps its marks for a take-over
    if (keepAccounts.length) {
      db.run(
        // a probe per old mark (G14), never a list of every message of those accounts
        `DELETE FROM forward_eligible WHERE arrived_at < ? AND (arrived_at < ? OR NOT EXISTS (
           SELECT 1 FROM messages m WHERE m.id = forward_eligible.message_id AND m.account_id IN (SELECT value FROM json_each(?))))`,
        now - FORWARD_ELIGIBLE_MS,
        now - FORWARD_TAKEOVER_MS,
        ids(keepAccounts),
      );
    } else db.run("DELETE FROM forward_eligible WHERE arrived_at < ?", now - FORWARD_ELIGIBLE_MS);
    const stale = db.all<{ id: number }>("SELECT id FROM forwards WHERE state = 'held' AND at < ?", now - FORWARD_HELD_MS);
    for (const r of stale) settle(db, r.id, "cancelled", "forward.reason.unanswered", now);
    // settled history (a queued forward's ops say how it went, until the ops themselves are pruned)
    db.run("DELETE FROM forwards WHERE state IN ('cancelled', 'failed', 'queued') AND at < ?", now - FORWARD_HISTORY_MS);
    // claims outlive their message's eligibility only while a forward of that message may still go (waiting, held,
    // on its way, or failed and retryable): a later one must never send it to an address again
    db.run(
      `DELETE FROM forward_recipients WHERE message_id NOT IN (SELECT message_id FROM forward_eligible)
       AND message_id NOT IN (SELECT message_id FROM forwards WHERE state IN ('waiting', 'held', 'sending', 'failed'))`,
    );
    return { cancelled: stale.length };
  });
}

/**
 * Plan 321 §5: the receive time of the account's earliest marked message not finished: a forward of it waiting, held,
 * being queued, or queued with a send not settled (queued or running); with `bodies`, one whose body hasn't arrived.
 */
export function unfinishedSince(db: Db, accountId: number, bodies: boolean, unplannedAfter?: number): number | null {
  // marks made after `unplannedAfter` were never planned here: unfinished whatever their forwards
  const unplanned = unplannedAfter === undefined ? "" : "e.message_id > ? OR ";
  return db.get<{ at: number | null }>(
    `SELECT MIN(coalesce(e.received_at, e.arrived_at)) AS at FROM forward_eligible e JOIN messages m ON m.id = e.message_id
     WHERE m.account_id = ? AND (${unplanned}${bodies ? "m.body_state = 'none' OR " : ""}EXISTS (
       SELECT 1 FROM forwards f WHERE f.message_id = e.message_id AND (f.state IN ('waiting', 'held', 'sending')
         OR (f.state = 'queued' AND EXISTS (SELECT 1 FROM json_each(f.op_ids_json) j JOIN ops o ON o.id = j.value WHERE o.state IN ('queued', 'running'))))))`,
    accountId,
    ...(unplannedAfter === undefined ? [] : [unplannedAfter]),
  )?.at ?? null;
}

/**
 * Plan 321 §5: another device is the account's home: what waits or is held is cancelled, a forward being queued stops
 * where it is, and its sends not settled are handed back for ops.cancelForwardOp.
 */
export function leaveHome(db: Db, accountId: number, reason: string, now: number): { cancelled: number; opIds: string[] } {
  return db.tx(() => {
    let cancelled = 0;
    const opIds: string[] = [];
    for (const r of db.all<{ id: number; state: ForwardRowState; op_ids_json: string }>("SELECT id, state, op_ids_json FROM forwards WHERE account_id = ? AND state IN ('waiting', 'held', 'sending', 'queued')", accountId)) {
      const ops = JSON.parse(r.op_ids_json) as (string | null)[];
      if (r.state === "waiting" || r.state === "held" || (r.state === "sending" && !ops.some(Boolean))) {
        settle(db, r.id, "cancelled", reason, now);
        cancelled++;
        continue;
      }
      // the parts not queued yet never go: partly sent, the queued ones cancelled below (or gone already)
      if (r.state === "sending") db.run("UPDATE forwards SET state = 'queued', reason = ?, at = ? WHERE id = ?", reason, now, r.id);
      for (const id of ops) if (id && db.get("SELECT 1 FROM ops WHERE id = ? AND state = 'queued'", id)) opIds.push(id);
    }
    return { cancelled, opIds };
  });
}

/** ops.cancelForwardOp's part (in its transaction): the forward's send never goes; nothing of it went: cancelled. */
export function forwardSendCancelled(db: Db, f: { id: number }, opId: string, reason: string, now: number): void {
  const r = db.get<{ state: ForwardRowState; op_ids_json: string }>("SELECT state, op_ids_json FROM forwards WHERE id = ?", f.id);
  if (!r || (r.state !== "queued" && r.state !== "sending")) return;
  const next = withoutSend(JSON.parse(r.op_ids_json) as (string | null)[], opId);
  db.run("UPDATE forwards SET op_ids_json = ?, state = ?, reason = ?, at = ? WHERE id = ?", JSON.stringify(next.opIds), r.state === "sending" ? "sending" : "queued", reason, now, f.id);
  if (next.cancelled && r.state === "queued") settle(db, f.id, "cancelled", reason, now);
}

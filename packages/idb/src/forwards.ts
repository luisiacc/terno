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
  type ForwardRuleRef,
} from "@terno/core";
import { BACKLOG_PAGE, filedFor, filingsByThread, forwardAction, membershipForwards, nextCategoryState, nextFilterState, readRuleState, receivedKey, ruleCurrent, withoutSend, type AddedBy, type ForwardBacklog, type ForwardFiling, type ForwardClaim, type ForwardFloor, type ForwardHold, type ForwardRow, type ForwardRuleState } from "@terno/store";
import { T, type Ctx, type R } from "./mail";

/** Plan 116's forwards on IndexedDB, like SQL's (packages/db/src/forwards.ts). */

/** a forward with its message's thread now (a merge moves the message; the row keeps the thread it was made in) */
const rowOf = (c: Ctx, r: R): ForwardRow => ({ ...toRow(r), threadId: (T(c, "messages").get(r.message_id)?.thread_id as number | undefined) ?? r.thread_id });

const toRow = (r: R): ForwardRow => ({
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
  filesUntil: r.files_until ?? null,
  filesMissing: r.files_missing === 1,
  opIds: JSON.parse(r.op_ids_json) as (string | null)[],
  reason: r.reason ?? null,
  createdAt: r.created_at,
  claimedAt: r.claimed_at ?? null,
  at: r.at,
});

interface Rule {
  ref: ForwardRuleRef;
  state: ForwardRuleState;
  to: Address[];
  filterEnabled: boolean;
}

function categoryRule(c: Ctx, id: number): Rule | null {
  const state = readRuleState(T(c, "categories").get(id)?.forward_json);
  return state ? { ref: { kind: "category", id }, state, to: state.addresses ?? [], filterEnabled: true } : null;
}

function filterRule(c: Ctx, id: number): Rule | null {
  const r = T(c, "filters").get(id);
  const state = readRuleState(r?.forward_json);
  const action = r ? forwardAction(JSON.parse(r.rule_json) as FilterRule) : null;
  return state && action ? { ref: { kind: "filter", id }, state, to: forwardAddresses(action.to), filterEnabled: r!.enabled === 1 } : null;
}

const ruleOf = (c: Ctx, ref: ForwardRuleRef) => (ref.kind === "category" ? categoryRule(c, ref.id) : filterRule(c, ref.id));

function liveRules(c: Ctx): Rule[] {
  const out: Rule[] = [];
  for (const r of T(c, "categories").all()) {
    if (!r.forward_json) continue;
    const rule = categoryRule(c, r.id);
    if (rule?.state.enabled) out.push(rule);
  }
  for (const r of T(c, "filters").all()) {
    if (!r.forward_json || r.enabled !== 1) continue;
    const rule = filterRule(c, r.id);
    if (rule?.state.enabled) out.push(rule);
  }
  return out;
}

export const forwardsActive = (c: Ctx): boolean => liveRules(c).length > 0;

function settle(c: Ctx, row: R, state: "cancelled" | "failed", reason: string | null, now: number): void {
  T(c, "forwards").update(row, { state, reason, at: now });
  for (const claim of T(c, "forward_recipients").by("fk_forward_id", row.id)) T(c, "forward_recipients").deleteRow(claim);
}

function cancelRule(c: Ctx, ref: ForwardRuleRef, reason: string, now: number): number {
  let n = 0;
  for (const r of T(c, "forwards").by("rule", ref.kind, ref.id)) {
    if (r.state !== "waiting" && r.state !== "held") continue;
    settle(c, r, "cancelled", reason, now);
    n++;
  }
  return n;
}

export function setCategoryForward(c: Ctx, categoryId: number, forward: CategoryForward | null, now: number): { changed: boolean } | null {
  const categories = T(c, "categories");
  const row = categories.get(categoryId);
  if (!row) return null;
  const prev = readRuleState(row.forward_json);
  const next = nextCategoryState(prev, forward, now);
  categories.update(row, { forward_json: next ? JSON.stringify(next) : null });
  const changed = !next || !next.enabled || next.rev !== prev?.rev;
  if (prev && changed) cancelRule(c, { kind: "category", id: categoryId }, "forward.reason.ruleChanged", now);
  return { changed };
}

/**
 * A filter was saved (mail.ts saveFilter): its state, and its forwards made under another revision stop waiting;
 * `paused` (plan 321, an import's): stopped in the same transaction, as Stop does.
 */
export function saveFilterForward(c: Ctx, id: number, wasEnabled: boolean, now: number, paused = false): void {
  const row = T(c, "filters").get(id);
  if (!row) return;
  const computed = nextFilterState(readRuleState(row.forward_json), JSON.parse(row.rule_json) as FilterRule, row.enabled === 1, wasEnabled, now);
  const next = computed && paused ? { ...computed, enabled: false } : computed;
  T(c, "filters").update(row, { forward_json: next ? JSON.stringify(next) : null });
  if (next && paused) cancelRule(c, { kind: "filter", id }, "forward.reason.stopped", now);
  const rule = filterRule(c, id);
  for (const r of T(c, "forwards").by("rule", "filter", id)) {
    if ((r.state === "waiting" || r.state === "held") && (!rule || !ruleCurrent(rule.state, r.rev, rule.filterEnabled))) settle(c, r, "cancelled", "forward.reason.ruleChanged", now);
  }
}

function ownAddresses(c: Ctx): Set<string> {
  const own = new Set<string>();
  for (const a of T(c, "accounts").all()) own.add(String(a.email).toLowerCase());
  for (const k of T(c, "correspondents").keysBy("own", 1)) own.add(String(k).toLowerCase());
  return own;
}

/** Ingest's part (in its command): live mail it inserted that may be forwarded, with its server's receive time (plan 321). */
export function markEligible(c: Ctx, messageIds: readonly number[], now: number, received: ReadonlyMap<string, number> = new Map()): void {
  if (!messageIds.length) return;
  const messages = T(c, "messages");
  const eligible = T(c, "forward_eligible");
  const own = ownAddresses(c);
  for (const id of messageIds) {
    const m = messages.get(id);
    if (!m || m.is_sent || m.is_draft || m.date < now - FORWARD_MAX_AGE_MS || own.has(String(m.from_email).toLowerCase()) || eligible.has(id)) continue;
    eligible.insert({ message_id: id, arrived_at: now, received_at: m.provider_msg_id == null ? null : (received.get(receivedKey(m.account_id, String(m.provider_msg_id))) ?? null) });
  }
}

/** a forward made now for a mark and a rule, waiting its 10 s */
function insertForward(c: Ctx, m: R, rule: Rule, now: number): ForwardRow {
  const row: R = {
    id: undefined, message_id: m.id, thread_id: m.thread_id, account_id: m.account_id, rule_kind: rule.ref.kind, rule_id: rule.ref.id, rev: rule.state.rev,
    to_json: JSON.stringify(rule.to), state: "waiting", due_at: now + FORWARD_DELAY_MS, files_until: null, files_missing: 0, op_ids_json: "[]", reason: null,
    created_at: now, claimed_at: null, at: now,
  };
  T(c, "forwards").insert(row);
  return toRow(row);
}

const ruleKey = (r: ForwardRuleRef & { accountId: number }) => `${r.kind}:${r.id}:${r.accountId}`;
/** a mark's server receive time, else its own */
const receivedOf = (e: R): number => (e.received_at as number | null | undefined) ?? e.arrived_at;

export function planForwards(c: Ctx, p: { messageIds?: readonly number[]; threadIds?: readonly number[]; filed?: readonly ForwardFiling[]; agentFiles: boolean; now: number; skipAccounts?: readonly number[]; skipRules?: readonly (ForwardRuleRef & { accountId: number })[]; floors?: readonly ForwardFloor[] }): ForwardRow[] {
  const rules = liveRules(c);
  if (!rules.length) return [];
  const floor = p.now - FORWARD_ELIGIBLE_MS;
  const messages = T(c, "messages");
  const eligibleTable = T(c, "forward_eligible");
  const candidates = new Set<number>(p.messageIds ?? []);
  for (const t of p.threadIds ?? []) for (const k of messages.keysBy("fk_thread_id", t)) candidates.add(Number(k));
  const filed = filingsByThread(p.filed);
  const skip = new Set(p.skipAccounts ?? []);
  const unapproved = new Set((p.skipRules ?? []).map(ruleKey));
  const floors = new Map((p.floors ?? []).map((f) => [f.accountId, f.after]));
  const forwards = T(c, "forwards");
  const made: ForwardRow[] = [];
  for (const messageId of [...candidates].sort((a, b) => a - b)) {
    const e = eligibleTable.get(messageId);
    const m = messages.get(messageId);
    if (!e || !m || e.arrived_at < floor || m.is_trash || m.is_spam || skip.has(m.account_id)) continue;
    const below = receivedOf(e) <= (floors.get(m.account_id) ?? -Infinity);
    for (const rule of rules) {
      // filed by hand into this category (only those the filing added: A3)
      const byHand = filedFor(filed, m.thread_id, rule.ref);
      // below a floor only a person's own filing of the conversation into that category counts (theirs, whenever)
      if ((below && !byHand) || e.arrived_at < rule.state.since || unapproved.has(ruleKey({ ...rule.ref, accountId: m.account_id }))) continue;
      if (rule.ref.kind === "category") {
        const membership = T(c, "thread_categories").get(m.thread_id, rule.ref.id);
        if (!membership || !membershipForwards({ addedBy: membership.added_by as AddedBy, addedAt: membership.added_at ?? 0 }, e.arrived_at, { filed: byHand, agentFiles: p.agentFiles })) continue;
      } else {
        const applied = T(c, "filter_applications").get(rule.ref.id, messageId);
        if (!applied || applied.applied_at > e.arrived_at + FORWARD_FILTER_LAG_MS) continue;
      }
      const existing = forwards.by("message_rule", messageId, rule.ref.kind, rule.ref.id)[0];
      if (existing && !(existing.state === "cancelled" && existing.reason === "forward.reason.left" && byHand)) continue;
      if (existing) forwards.deleteRow(existing);
      made.push(insertForward(c, m, rule, p.now));
    }
  }
  return made;
}

/** Plan 321 §5, a take-over's backlog (see the store's `backlog`): by receive time, past plan 116's live-only gates. */
/**
 * The `limit` marks with the smallest message ids after `after`, in order: one pass over the keys keeping a bounded
 * max-heap (A15: a page never sorts every mark, and the rows it reads are its own); `more`: marks past the page remain.
 */
function markPage(c: Ctx, after: number, limit: number): { page: R[]; more: boolean } {
  const table = T(c, "forward_eligible");
  const heap: number[] = [];
  let more = false;
  const up = (i: number) => {
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent]! >= heap[i]!) return;
      [heap[parent], heap[i]] = [heap[i]!, heap[parent]!];
      i = parent;
    }
  };
  const down = (i: number) => {
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let top = i;
      if (l < heap.length && heap[l]! > heap[top]!) top = l;
      if (r < heap.length && heap[r]! > heap[top]!) top = r;
      if (top === i) return;
      [heap[top], heap[i]] = [heap[i]!, heap[top]!];
      i = top;
    }
  };
  for (const e of table.all()) {
    const id = e.message_id as number;
    if (id <= after) continue;
    if (heap.length < limit) {
      heap.push(id);
      up(heap.length - 1);
    } else if (id < heap[0]!) {
      more = true;
      heap[0] = id;
      down(0);
    } else more = true;
  }
  return { page: heap.sort((a, b) => a - b).map((id) => table.get(id)!), more };
}

export function forwardBacklog(c: Ctx, p: { accountId: number; from: number; to: number; filedAfter?: number; now: number; skipRules?: readonly (ForwardRuleRef & { accountId: number })[]; plan: boolean; after?: number; limit?: number }): ForwardBacklog {
  const out: ForwardBacklog = { messages: 0, first: null, last: null, made: [], next: null };
  const rules = liveRules(c);
  if (!rules.length || p.to <= p.from) return out;
  const messages = T(c, "messages");
  const forwards = T(c, "forwards");
  const unapproved = new Set((p.skipRules ?? []).map(ruleKey));
  const from = Math.max(p.from, p.now - FORWARD_MAX_AGE_MS);
  // one page of marks by message id (A15): what isn't the account's, its range or is in Trash or Spam is passed over
  const { page, more } = markPage(c, p.after ?? 0, Math.max(1, p.limit ?? BACKLOG_PAGE));
  if (more) out.next = page[page.length - 1]!.message_id as number;
  const marks: { m: R; at: number }[] = [];
  for (const e of page) {
    const at = receivedOf(e);
    if (at < from || at >= p.to) continue;
    const m = messages.get(e.message_id);
    if (m && m.account_id === p.accountId && !m.is_trash && !m.is_spam) marks.push({ m, at });
  }
  marks.sort((a, b) => a.at - b.at || a.m.id - b.m.id);
  for (const { m, at } of marks) {
    let counted = false;
    for (const rule of rules) {
      if (at < rule.state.since || unapproved.has(ruleKey({ ...rule.ref, accountId: m.account_id }))) continue;
      if (rule.ref.kind === "category") {
        const membership = T(c, "thread_categories").get(m.thread_id, rule.ref.id);
        if (!membership || (p.filedAfter !== undefined && (membership.added_at ?? 0) <= p.filedAfter)) continue;
      } else if (p.filedAfter !== undefined || !T(c, "filter_applications").get(rule.ref.id, m.id)) continue;
      if (forwards.by("message_rule", m.id, rule.ref.kind, rule.ref.id).length) continue;
      counted = true;
      if (p.plan) out.made.push(insertForward(c, m, rule, p.now));
    }
    if (!counted) continue;
    out.messages++;
    out.first ??= at;
    out.last = at;
  }
  return out;
}

/** Plan 321 §5: the latest receive time of the account's marks (a planned move's hand-over point) */
export function markedThrough(c: Ctx, accountId: number): number | null {
  const messages = T(c, "messages");
  let at: number | null = null;
  for (const e of T(c, "forward_eligible").all()) {
    const time = receivedOf(e);
    if ((at === null || time > at) && messages.get(e.message_id)?.account_id === accountId) at = time;
  }
  return at;
}

/** Plan 321 §5: the newest mark's message id (0: none), a planned move's boundary */
export function lastMark(c: Ctx): number {
  let id = 0;
  for (const e of T(c, "forward_eligible").all()) if ((e.message_id as number) > id) id = e.message_id as number;
  return id;
}

export function eligiblePage(c: Ctx, now: number, after: number, limit: number): number[] {
  const out: number[] = [];
  for (const r of T(c, "forward_eligible").all()) if (r.message_id > after && r.arrived_at >= now - FORWARD_ELIGIBLE_MS) out.push(r.message_id);
  return out.sort((a, b) => a - b).slice(0, limit);
}

export function getForward(c: Ctx, id: number): ForwardRow | null {
  const r = T(c, "forwards").get(id);
  return r ? rowOf(c, r) : null;
}

const OPEN = new Set(["waiting", "held", "sending", "queued"]);

export function listForwards(c: Ctx, limit: number): ForwardRow[] {
  const open: R[] = [], settled: R[] = [];
  for (const r of T(c, "forwards").all()) (OPEN.has(r.state) ? open : r.state === "cancelled" || r.state === "failed" ? settled : null)?.push(r);
  open.sort((a, b) => b.id - a.id);
  settled.sort((a, b) => b.at - a.at || b.id - a.id);
  const first = open.slice(0, limit);
  return [...first, ...settled.slice(0, Math.max(0, limit - first.length))].map((r) => rowOf(c, r));
}

function madeLately(c: Ctx, ref: ForwardRuleRef, now: number): number {
  let n = 0;
  for (const r of T(c, "forwards").by("rule", ref.kind, ref.id)) if (r.claimed_at != null && r.claimed_at >= now - FORWARD_CAP_WINDOW_MS) n++;
  return n;
}

export function forwardHolds(c: Ctx, now: number): ForwardHold[] {
  const held = new Map<string, { rule: ForwardRuleRef; held: number }>();
  for (const r of T(c, "forwards").by("state", "held")) {
    const key = `${r.rule_kind}:${r.rule_id}`;
    const h = held.get(key) ?? { rule: { kind: r.rule_kind, id: r.rule_id }, held: 0 };
    h.held++;
    held.set(key, h);
  }
  return [...held.values()].map((h) => ({ ...h, count: madeLately(c, h.rule, now) }));
}

export function forwardWork(c: Ctx, now: number, limit: number, after?: { dueAt: number; id: number }): ForwardRow[] {
  const forwards = T(c, "forwards");
  const rows = [...forwards.by("state", "waiting").filter((r) => r.due_at <= now), ...forwards.by("state", "sending")]
    .filter((r) => !after || r.due_at > after.dueAt || (r.due_at === after.dueAt && r.id > after.id));
  return rows.sort((a, b) => a.due_at - b.due_at || a.id - b.id).slice(0, limit).map((r) => rowOf(c, r));
}

export const waitingCount = (c: Ctx): number => T(c, "forwards").count("state", "waiting");

export function cancelWaiting(c: Ctx, upTo: number, now: number): number {
  let n = 0;
  for (const r of T(c, "forwards").by("state", "waiting")) {
    if (r.id > upTo) continue;
    settle(c, r, "cancelled", null, now);
    n++;
  }
  return n;
}

export function filesReady(c: Ctx, p: { messageIds?: readonly number[]; threadIds?: readonly number[] }, now: number): number {
  const messages = new Set(p.messageIds ?? []);
  for (const t of p.threadIds ?? []) for (const k of T(c, "messages").keysBy("fk_thread_id", t)) messages.add(Number(k));
  let n = 0;
  for (const r of T(c, "forwards").by("state", "waiting")) {
    if (r.files_until == null || r.due_at <= now || !messages.has(r.message_id)) continue;
    T(c, "forwards").update(r, { due_at: now, at: now });
    n++;
  }
  return n;
}

export function nextForwardDue(c: Ctx, skipAccounts: readonly number[] = []): number | null {
  const skip = new Set(skipAccounts);
  let due: number | null = null;
  for (const r of T(c, "forwards").by("state", "waiting")) if (!skip.has(r.account_id) && (due === null || r.due_at < due)) due = r.due_at;
  for (const r of T(c, "forwards").by("state", "held")) if (due === null || r.at + FORWARD_HELD_MS < due) due = r.at + FORWARD_HELD_MS;
  return due;
}

export function forwardRuleGone(c: Ctx, ref: ForwardRuleRef, now: number): number {
  return cancelRule(c, ref, "forward.reason.ruleChanged", now);
}

export function cancelForwards(c: Ctx, ids: readonly number[], now: number): ForwardRow[] {
  const out: ForwardRow[] = [];
  for (const id of new Set(ids)) {
    const r = T(c, "forwards").get(id);
    if (r?.state !== "waiting" && r?.state !== "held") continue;
    settle(c, r, "cancelled", null, now);
    out.push(getForward(c, id)!);
  }
  return out;
}

export function claimForward(c: Ctx, id: number, now: number, o: { filesMissing: boolean; own: readonly string[] }): ForwardClaim {
  const forwards = T(c, "forwards");
  const raw = forwards.get(id);
  if (!raw || raw.state !== "waiting" || raw.due_at > now) return { kind: "none" };
  const cancel = (reason: string): ForwardClaim => {
    settle(c, raw, "cancelled", reason, now);
    return { kind: "cancelled", row: getForward(c, id)! };
  };
  const ref: ForwardRuleRef = { kind: raw.rule_kind, id: raw.rule_id };
  const rule = ruleOf(c, ref);
  if (!rule || !ruleCurrent(rule.state, raw.rev, rule.filterEnabled)) return cancel("forward.reason.ruleChanged");
  const m = T(c, "messages").get(raw.message_id);
  if (!m) return cancel("forward.reason.gone");
  if (m.is_trash || m.is_spam) return cancel("forward.reason.trash");
  if (ref.kind === "category" && !T(c, "thread_categories").has(m.thread_id, ref.id)) return cancel("forward.reason.left");
  // a filter edited since: what it was applied to was forgotten (another definition, the same revision of addresses)
  if (ref.kind === "filter" && !T(c, "filter_applications").has(ref.id, raw.message_id)) return cancel("forward.reason.ruleChanged");
  if (rule.state.approvedUntil < now && madeLately(c, ref, now) >= FORWARD_CAP) {
    forwards.update(raw, { state: "held", at: now });
    return { kind: "held", row: getForward(c, id)! };
  }
  const skip = new Set([String(m.from_email).toLowerCase(), ...o.own.map((e) => e.toLowerCase())]);
  const claims = T(c, "forward_recipients");
  const to: Address[] = [];
  for (const a of forwardAddresses(JSON.parse(raw.to_json) as Address[])) {
    const address = a.email.toLowerCase();
    if (skip.has(address)) continue;
    const owner = claims.get(raw.message_id, address);
    if (owner && owner.forward_id !== id) continue;
    if (!owner) claims.insert({ message_id: raw.message_id, address, forward_id: id });
    to.push(a);
  }
  if (!to.length) return cancel("forward.reason.alreadySent");
  const chunks = forwardChunks(to);
  forwards.update(raw, { state: "sending", to_json: JSON.stringify(to), op_ids_json: JSON.stringify(chunks.map(() => null)), files_missing: o.filesMissing ? 1 : 0, claimed_at: raw.claimed_at ?? now, reason: null, at: now });
  return { kind: "go", row: getForward(c, id)!, chunks, filesMissing: o.filesMissing };
}

export function waitForFiles(c: Ctx, id: number, until: number, now: number): boolean {
  const r = T(c, "forwards").get(id);
  if (r?.state !== "waiting") return false;
  T(c, "forwards").update(r, { due_at: until, files_until: until, at: now });
  return true;
}

export function forwardSendOpen(c: Ctx, f: { id: number; chunk: number }): boolean {
  const r = T(c, "forwards").get(f.id);
  if (r?.state !== "sending") return false;
  const ops = JSON.parse(r.op_ids_json) as (string | null)[];
  return f.chunk >= 0 && f.chunk < ops.length && ops[f.chunk] === null;
}

export function linkForwardSend(c: Ctx, f: { id: number; chunk: number }, opId: string, now: number): void {
  const r = T(c, "forwards").get(f.id)!;
  const ops = JSON.parse(r.op_ids_json) as (string | null)[];
  ops[f.chunk] = opId;
  T(c, "forwards").update(r, { op_ids_json: JSON.stringify(ops), state: ops.every(Boolean) ? "queued" : "sending", at: now });
}

export function failForward(c: Ctx, id: number, reason: string, now: number): void {
  const r = T(c, "forwards").get(id);
  if (r?.state !== "sending") return;
  const ops = JSON.parse(r.op_ids_json) as (string | null)[];
  // a send already queued goes on (its op says how it went); the ones that can't go stay null: partly sent
  if (ops.some(Boolean)) {
    T(c, "forwards").update(r, { state: "queued", reason, at: now });
    return;
  }
  settle(c, r, "failed", reason, now);
}

export function retryForward(c: Ctx, id: number, now: number, failedOps: readonly string[]): ForwardRow | null {
  const r = T(c, "forwards").get(id);
  if (!r) return null;
  const ops = JSON.parse(r.op_ids_json) as (string | null)[];
  const failed = new Set(failedOps);
  const retryable = r.state === "failed" || (r.state === "queued" && ops.length > 0 && ops.every((op) => op === null || failed.has(op)));
  if (!retryable) return null;
  T(c, "forwards").update(r, { state: "waiting", due_at: now, files_until: null, op_ids_json: "[]", reason: null, at: now });
  return getForward(c, id);
}

function setRuleState(c: Ctx, ref: ForwardRuleRef, patch: Partial<ForwardRuleState>): boolean {
  const table = T(c, ref.kind === "category" ? "categories" : "filters");
  const row = table.get(ref.id);
  const state = readRuleState(row?.forward_json);
  if (!row || !state) return false;
  table.update(row, { forward_json: JSON.stringify({ ...state, ...patch }) });
  return true;
}

export function approveRule(c: Ctx, ref: ForwardRuleRef, now: number): number {
  if (!setRuleState(c, ref, { approvedUntil: now + FORWARD_APPROVAL_MS })) return 0;
  let n = 0;
  for (const r of T(c, "forwards").by("rule", ref.kind, ref.id)) {
    if (r.state !== "held") continue;
    T(c, "forwards").update(r, { state: "waiting", due_at: now + FORWARD_DELAY_MS, at: now });
    n++;
  }
  return n;
}

export function stopRule(c: Ctx, ref: ForwardRuleRef, now: number): number {
  setRuleState(c, ref, { enabled: false });
  return cancelRule(c, ref, "forward.reason.stopped", now);
}

export function pruneForwards(c: Ctx, now: number, keepAccounts: readonly number[] = []): { cancelled: number } {
  const eligible = T(c, "forward_eligible");
  // plan 321 §5: an account with a synced forward keeps its marks for a take-over
  const keep = new Set(keepAccounts);
  for (const r of eligible.all()) {
    if (r.arrived_at >= now - FORWARD_ELIGIBLE_MS) continue;
    if (r.arrived_at >= now - FORWARD_TAKEOVER_MS && keep.size && keep.has(T(c, "messages").get(r.message_id)?.account_id as number)) continue;
    eligible.deleteRow(r);
  }
  const forwards = T(c, "forwards");
  let cancelled = 0;
  for (const r of forwards.by("state", "held")) {
    if (r.at >= now - FORWARD_HELD_MS) continue;
    settle(c, r, "cancelled", "forward.reason.unanswered", now);
    cancelled++;
  }
  for (const r of forwards.all()) {
    if ((r.state === "cancelled" || r.state === "failed" || r.state === "queued") && r.at < now - FORWARD_HISTORY_MS) forwards.deleteRow(r);
  }
  // claims outlive their message's eligibility only while a forward of that message may still go
  const claims = T(c, "forward_recipients");
  const mayGo = new Set<number>();
  for (const r of forwards.all()) if (r.state === "waiting" || r.state === "held" || r.state === "sending" || r.state === "failed") mayGo.add(r.message_id);
  for (const r of claims.all()) if (!eligible.has(r.message_id) && !mayGo.has(r.message_id)) claims.deleteRow(r);
  return { cancelled };
}

const OPS_UNSETTLED = new Set(["queued", "running"]);

/** Plan 321 §5: the receive time of the account's earliest marked message not finished (see the SQL store's). */
export function unfinishedSince(c: Ctx, accountId: number, bodies: boolean, unplannedAfter?: number): number | null {
  const messages = T(c, "messages");
  const forwards = T(c, "forwards");
  const ops = T(c, "ops");
  let at: number | null = null;
  for (const e of T(c, "forward_eligible").all()) {
    const time = (e.received_at as number | null | undefined) ?? e.arrived_at;
    if (at !== null && time >= at) continue;
    const m = messages.get(e.message_id);
    if (!m || m.account_id !== accountId) continue;
    // marks made after `unplannedAfter` were never planned here: unfinished whatever their forwards
    const open = (unplannedAfter !== undefined && (e.message_id as number) > unplannedAfter) || (bodies && m.body_state === "none") || forwards.by("fk_message_id", e.message_id).some((f) =>
      f.state === "waiting" || f.state === "held" || f.state === "sending" || (f.state === "queued" && (JSON.parse(f.op_ids_json) as (string | null)[]).some((id) => id !== null && OPS_UNSETTLED.has(ops.get(id)?.state as string))));
    if (open) at = time;
  }
  return at;
}

/** Plan 321 §5: another device is the account's home (see the SQL store's). */
export function leaveHome(c: Ctx, accountId: number, reason: string, now: number): { cancelled: number; opIds: string[] } {
  const forwards = T(c, "forwards");
  const ops = T(c, "ops");
  let cancelled = 0;
  const opIds: string[] = [];
  for (const state of ["waiting", "held", "sending", "queued"]) {
    for (const r of forwards.by("state", state)) {
      if (r.account_id !== accountId) continue;
      const ids = JSON.parse(r.op_ids_json) as (string | null)[];
      if (state === "waiting" || state === "held" || (state === "sending" && !ids.some(Boolean))) {
        settle(c, r, "cancelled", reason, now);
        cancelled++;
        continue;
      }
      // the parts not queued yet never go: partly sent, the queued ones cancelled by the caller (or gone already)
      if (state === "sending") forwards.update(r, { state: "queued", reason, at: now });
      for (const id of ids) if (id && ops.get(id)?.state === "queued") opIds.push(id);
    }
  }
  return { cancelled, opIds };
}

/** ops.cancelForwardOp's part (in its command): the forward's send never goes; nothing of it went: cancelled. */
export function forwardSendCancelled(c: Ctx, f: { id: number }, opId: string, reason: string, now: number): void {
  const r = T(c, "forwards").get(f.id);
  if (!r || (r.state !== "queued" && r.state !== "sending")) return;
  const next = withoutSend(JSON.parse(r.op_ids_json) as (string | null)[], opId);
  const updated = T(c, "forwards").update(r, { op_ids_json: JSON.stringify(next.opIds), reason, at: now });
  if (next.cancelled && r.state === "queued") settle(c, updated, "cancelled", reason, now);
}

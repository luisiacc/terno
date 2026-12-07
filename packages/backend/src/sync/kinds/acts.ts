import { ANSWERED_WITH_PROMISE, datedScheduleSnapshot, handoffOfTarget, promiseScheduleSnapshot, type HandedSync, type ItemChanges, type ItemIdentity, type MailStore, type SyncChange } from "@terno/store";
import { dayKeyOf, HANDED, refKey, type DatedRow, type FollowupRow, type HandedTo, type PreparedReply, type ReplyState } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { joinChanges } from "../changes";
import type { RecordsEngine } from "../engine";
import { accountKey, accountOfKey, InvalidRecord, type ApplyResult, type KindAdapter, type RemoteChange } from "../kinds";
import { recordKey, splitKey, type SyncThreads } from "../threads";
import { patchesFor, rowItems } from "../../today-rows";
import { scheduleChanges } from "../../today-schedule";

/**
 * Plan 320 §6: the person's acts on AI rows follow them to their other devices. Done, Remove, Later, Change…, an Undo that
 * reopens and Hand to… on a dated item, a follow-up (a promise of yours, a wait, a promise owed to you) or an item the
 * person's words brought; and Reply ready used or dismissed (and their Undo).
 *
 * **One record an item** (`act`, ungated, the person's mark, expiring 120 days after its last write). Its value is the
 * item's state as the person left it (open, with its Later and its own day; done; removed; handed to someone), whole, so
 * the newest act wins and an offline device that only sees the last still ends where the person did. Only the person's
 * commands write one (`items`, `reply`, `handedMaker`), in the same unit as the change; a closing by mail, a reader's move or
 * settle, and presentation (the Inbox's top, a summary's line) never do.
 *
 * **Identity, frozen at extraction.** The stable key is the message's (sync/threads.ts: Gmail's or Outlook's id, IMAP's
 * Message-ID only when it's the account's one message with it) and the item's own: its source, its place in the message and
 * a hash of its words as the reader first wrote them (`today.identities`, SQL v91). The value carries a fallback: the item's
 * kind and due day as read. An act lands on the item its key names, else on the message's one item of that kind and day
 * (two devices that worded it differently), else it waits.
 *
 * **Waiting.** An act whose message or item isn't here waits in the mirror (anchored by its message key) and lands when the
 * reader writes the item (`extracted`, after the reader's commit); seven days after it came, it's dropped silently (the row
 * it named doesn't exist here). The mirror's own bound (30 days, 10,000) takes it away later.
 *
 * **Newest wins across keys.** Two devices that read an item differently write under two keys; a device folds every act
 * record bound to the item's thread that lands on the item, newest clock first, whatever order they came in.
 */

export const ACT_KIND = "act";
const DAY = 86_400_000;
/** plan 320 §6: an act goes 120 days after its last write */
export const ACT_TTL_MS = 120 * DAY;
/** an act that names no row here waits this long for the reader to write one */
export const ACT_WAIT_MS = 7 * DAY;
/** acts applied in the current page, remembered at most (and for a minute: the mirror has them after the page's slice) */
const RECENT_MAX = 10_000;
const RECENT_MS = 60_000;
const PART = "\u0002";

export type ItemSource = ItemIdentity["source"];

/**
 * The person's own day for an item (Change…): a timed one is its instant (`at`, each device its own day and clock of it), an
 * untimed one its calendar day (`day`, the same day everywhere); `changedAt`, when the person changed it (A12, G6).
 */
export type ItemSched = { day: string; at: number; timed: boolean; changedAt?: number };

/** The person's state of an item after their act: what another device puts its row in. */
export type ItemState = { state: "open"; until: number | null; sched: ItemSched | null } | { state: "done" | "dismissed" } | { state: "handed"; to: HandedTo };

export type ItemActValue = { src: ItemSource; kind: string; day: string; at: number } & ItemState;
export type ReplyActValue = { src: "reply"; state: Extract<ReplyState, "used" | "dismissed" | "ready">; at: number };
export type ActValue = ItemActValue | ReplyActValue;

/** A row as an act leaves it: what `stateOf` reads (a dated item's, a follow-up's or a wanted item's). */
export interface ItemNow {
  id: number;
  kind: string;
  state: string;
  closedReason: string | null;
  deferredUntil: number | null;
  dueAt: number;
  dueDay?: string | null;
  timed?: boolean;
  changedAt?: number | null;
  handedTo?: HandedTo | null;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const time = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const text = (v: unknown, max = 400): v is string => typeof v === "string" && v.length <= max;
const parse = (s: string): unknown => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

/** cyrb53: a short, synchronous hash of an item's words, for its key (a collision only makes the fallback decide) */
export function textHash(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const SOURCE_TAG: Record<ItemSource, string> = { dated: "d", promise: "p", wanted: "w" };
const TAG_SOURCE: Record<string, ItemSource | "reply"> = { d: "dated", p: "promise", w: "wanted", r: "reply" };

/** a quote as a wanted item's discriminator: case and spacing aside */
const normalQuote = (q: string): string => q.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * An item's words, hashed for its key. A wanted item has no place in its message, so its kind, frozen day and quote are in
 * it too (A6: two "Spin class" rows of one message, on the 9th and the 16th, are two keys).
 */
export const itemHash = (i: Pick<ItemIdentity, "source" | "text" | "kind" | "day" | "quote">): string => textHash(i.source === "wanted" ? [i.text, i.kind, i.day, normalQuote(i.quote ?? "")].join(PART) : i.text);

/** an item's part of its key, after its message's: source, place and words' hash */
const itemPart = (i: Pick<ItemIdentity, "source" | "item" | "text" | "kind" | "day" | "quote">): string => `${SOURCE_TAG[i.source]}:${i.item}:${itemHash(i)}`;

/** A key's parts: its mail account (`accountKey`), message key, and what of the message it names. */
export function parseActKey(key: string): { account: string; msgKey: string; src: ItemSource | "reply"; item: number; hash: string } | null {
  const split = splitKey(key);
  const at = split ? split.part.lastIndexOf(PART) : -1;
  if (!split || at <= 0) return null;
  const msgKey = split.part.slice(0, at);
  const [tag, item, hash] = split.part.slice(at + 1).split(":");
  const src = TAG_SOURCE[tag ?? ""];
  if (!src) return null;
  if (src === "reply") return { account: split.account, msgKey, src, item: -1, hash: "" };
  const n = Number(item);
  return Number.isSafeInteger(n) && hash ? { account: split.account, msgKey, src, item: n, hash } : null;
}

export function readAct(raw: unknown): ActValue | null {
  if (!isObject(raw) || !time(raw.at)) return null;
  if (raw.src === "reply") return raw.state === "used" || raw.state === "dismissed" || raw.state === "ready" ? { src: "reply", state: raw.state, at: raw.at } : null;
  if ((raw.src !== "dated" && raw.src !== "promise" && raw.src !== "wanted") || !text(raw.kind, 40) || !text(raw.day, 10)) return null;
  const base = { src: raw.src, kind: raw.kind, day: raw.day, at: raw.at } as const;
  if (raw.state === "done" || raw.state === "dismissed") return { ...base, state: raw.state };
  if (raw.state === "handed") {
    const to = raw.to;
    return isObject(to) && text(to.name, 200) && text(to.email, 320) && to.email ? { ...base, state: "handed", to: { name: to.name, email: to.email } } : null;
  }
  if (raw.state !== "open") return null;
  const until = raw.until == null ? null : time(raw.until) ? raw.until : undefined;
  const s = raw.sched;
  const sched = s == null ? null : isObject(s) && text(s.day, 10) && time(s.at) && typeof s.timed === "boolean" && (s.changedAt == null || time(s.changedAt)) ? { day: s.day, at: s.at, timed: s.timed, ...(s.changedAt != null && { changedAt: s.changedAt as number }) } : undefined;
  return until === undefined || sched === undefined ? null : { ...base, state: "open", until, sched };
}

/**
 * The person's state of a row (a follow-up's wait puts off its own day, so its Later is that day); null: closed by mail, the
 * reader or anything but the person (never written, never undone from another device).
 */
export function stateOf(source: ItemSource, r: ItemNow): ItemState | null {
  const open = r.state === "open" || (source === "promise" && r.state === "due");
  if (open) {
    const until = source === "promise" && r.kind === "awaiting" ? r.dueAt : r.deferredUntil;
    const sched = source !== "wanted" && r.changedAt != null ? { day: r.dueDay || dayKeyOf(r.dueAt), at: r.dueAt, timed: r.timed === true, changedAt: r.changedAt } : null;
    return { state: "open", until: until ?? null, sched };
  }
  if (r.closedReason === "user" && (r.state === "done" || r.state === "dismissed")) return { state: r.state };
  if (r.closedReason === HANDED && r.state === "done" && r.handedTo) return { state: "handed", to: r.handedTo };
  return null;
}

/** a day as the person set it: a timed one by its instant (its day differs by zone), an untimed one by its calendar day */
const schedKey = (s: ItemSched | null): string => (!s ? "" : s.timed ? `t|${s.at}` : `d|${s.day}`);

const stateKey = (s: ItemState): string => (s.state === "open" ? `open|${s.until ?? ""}|${schedKey(s.sched)}` : s.state === "handed" ? `handed|${s.to.email.toLowerCase()}` : s.state);

/**
 * The local item an act names: its own (place and words), else the message's one item of its kind and day. A key two
 * items here share names neither (it waits).
 */
export function matchItem(items: readonly ItemIdentity[], key: { src: ItemSource; item: number; hash: string }, value: Pick<ItemActValue, "kind" | "day">): ItemIdentity | null {
  const mine = items.filter((i) => i.source === key.src);
  const exact = mine.filter((i) => i.item === key.item && itemHash(i) === key.hash);
  if (exact.length) return exact.length === 1 ? exact[0]! : null;
  const loose = mine.filter((i) => i.kind === value.kind && i.day === value.day);
  return loose.length === 1 ? loose[0]! : null;
}

// ───────────────────────────── applying (the UI's commands, remote mode) ─────────────────────────────

type Row = DatedRow | FollowupRow | (ItemNow & { revision: number; sameAs?: string | null });

const rowOf = async (store: Pick<MailStore, "dated" | "followups" | "whatMatters">, i: Pick<ItemIdentity, "source" | "id">): Promise<Row | null> => {
  if (i.source === "dated") return store.dated.get(i.id);
  if (i.source === "promise") return store.followups.get(i.id);
  const w = await store.whatMatters.wanted.get(i.id);
  return w ? { ...w, changedAt: null, handedTo: null } : null;
};

/** a row What matters acts on as a row (its members, what its promises answer): a dated item, a promise of yours */
const actsAsRow = (i: ItemIdentity) => i.source === "dated" || (i.source === "promise" && i.kind === "promise");

type ApplyStore = Pick<MailStore, "dated" | "followups" | "today" | "whatMatters" | "replies">;

/**
 * Another device's act on a local item, through the commands the UI uses (What matters' act on its row and members, Change…,
 * a follow-up's own act, the wanted store's), never recording anything. A row closed by mail or the reader stays as it is.
 * True when something changed. The caller runs it alone with What matters' matcher; `now` is this Mac's.
 */
export async function applyItemAct(store: ApplyStore, item: ItemIdentity, v: ItemActValue, now: number): Promise<boolean> {
  const row = await rowOf(store, item);
  if (!row) return false;
  const here = stateOf(item.source, row);
  // a request a promise's Done settled with it is the person's too: its Reopen puts it back
  const answered = here === null && row.closedReason === ANSWERED_WITH_PROMISE && v.state === "open";
  if (here === null && !answered) return false;
  if (here && stateKey(here) === stateKey(v)) return false;
  const seen = { source: item.source === "wanted" ? ("dated" as const) : item.source, id: item.id, revision: row.revision };
  if (v.state !== "open") {
    if (actsAsRow(item)) {
      const items = await rowItems(store, [seen as { source: "dated" | "promise"; id: number; revision: number }], v.state !== "dismissed");
      if (!items) return false;
      const p = v.state === "handed" ? { dated: { state: "done" as const, closedReason: HANDED, closedAt: v.at, handedTo: v.to }, promise: { state: "done" as const, inboxState: "none" as const, closedReason: HANDED, closedAt: v.at, handedTo: v.to } } : patchesFor(v.state === "done" ? "done" : "dismiss", v.at, undefined);
      return (
        (await store.today.act({
          dated: [...items.datedNow.map((r) => ({ id: r.id, revision: items.at.get(refKey({ source: "dated", id: r.id })) ?? r.revision, patch: p.dated })), ...items.answered.map((r) => ({ id: r.id, revision: r.revision, patch: { state: "settled" as const, closedReason: ANSWERED_WITH_PROMISE, closedAt: v.at } }))],
          promises: items.promisesNow.map((r) => ({ id: r.id, revision: items.at.get(refKey({ source: "promise", id: r.id })) ?? r.revision, patch: p.promise })),
        })) !== null
      );
    }
    const state = v.state === "dismissed" ? "dismissed" : "done";
    if (item.source === "promise") return (await store.followups.update(item.id, row.revision, { state, inboxState: "none", closedReason: "user", closedAt: v.at })) !== null;
    return (await store.whatMatters.wanted.act([{ id: item.id, revision: row.revision, patch: { state, closedReason: "user", closedAt: v.at } }])) !== null;
  }
  let changed = false;
  let current: Row | null = row;
  // reopened (an Undo there), with its Later as it was
  if (here?.state !== "open") {
    if (item.source === "wanted") changed = (await store.whatMatters.wanted.act([{ id: item.id, revision: row.revision, patch: { state: "open", closedReason: null, closedAt: null, deferredUntil: v.until } }])) !== null;
    else if (item.source === "dated") changed = (await store.today.act({ dated: [{ id: item.id, revision: row.revision, patch: { state: "open", closedReason: null, closedAt: null, deferredUntil: v.until, handedTo: null } }], promises: [] })) !== null;
    else if (item.kind === "awaiting") changed = (await store.followups.update(item.id, row.revision, { state: "open", inboxState: "none", closedReason: null, closedAt: null, ...(v.until !== null && { dueAt: v.until }) })) !== null;
    else {
      // G7: a promise's Done settled the requests it answers; its Reopen puts them back (as its Undo does there), unless an
      // act of their own closed them since (then they're no longer settled as answered)
      const answered = actsAsRow(item) ? await answeredBy(store, row as FollowupRow) : [];
      changed = (await store.today.act({ dated: answered.map((r) => ({ id: r.id, revision: r.revision, patch: { state: "open" as const, closedReason: null, closedAt: null } })), promises: [{ id: item.id, revision: row.revision, patch: { state: "open", inboxState: "none", closedReason: null, closedAt: null, deferredUntil: v.until, handedTo: null } }] })) !== null;
    }
    if (!changed) return false;
    current = await rowOf(store, item);
  }
  // its own day (Change…), or the mail's again (its Undo)
  if (current && actsAsRow(item)) {
    const had = stateOf(item.source, current);
    const sched = had?.state === "open" ? had.sched : null;
    if (v.sched && schedKey(sched) !== schedKey(v.sched)) {
      changed = (await changeDay(store, item, current, v.sched, v.sched.changedAt ?? v.at, now)) || changed;
      current = await rowOf(store, item);
    } else if (!v.sched && sched) {
      changed = (await mailDay(store, item, current)) || changed;
      current = await rowOf(store, item);
    }
  }
  // its Later (a Change… clears it, so after)
  if (current) {
    const had = stateOf(item.source, current);
    if (had?.state === "open" && had.until !== v.until) changed = (await later(store, item, current, v.until)) || changed;
  }
  return changed;
}

/** "HH:MM", local */
const clockOf = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/**
 * Another device's Change…: a timed day is its instant, as this Mac's day and clock read it; an untimed one its calendar day
 * (A12). Placed as the person's was when they made it (`changedAt`), never checked against now again (it was ahead then:
 * G6); a promise is due by this Mac's `now`.
 */
async function changeDay(store: ApplyStore, item: ItemIdentity, row: Row, sched: ItemSched, changedAt: number, now: number): Promise<boolean> {
  const seen = { source: item.source as "dated" | "promise", id: item.id, revision: row.revision };
  const members = await store.today.members([row.sameAs ?? refKey(seen)]);
  const ask = sched.timed ? { day: dayKeyOf(sched.at), time: clockOf(sched.at) } : { day: sched.day, time: null };
  try {
    return (await store.today.schedule(scheduleChanges(seen, row as DatedRow | FollowupRow, members, ask, changedAt, { synced: { now } }))) !== null;
  } catch (error) {
    if (error instanceof RpcError) return false;
    throw error;
  }
}

/** the mail's own schedule back (another device's Undo of a Change…), as that Undo would leave it here */
async function mailDay(store: ApplyStore, item: ItemIdentity, row: Row): Promise<boolean> {
  if (item.source === "dated") {
    const r = row as DatedRow;
    const from = r.changedFrom;
    if (!from) return false;
    return store.today.unschedule({ dated: [{ ...datedScheduleSnapshot(r), revision: r.revision - 1, dueDay: from.dueDay, dueAt: from.dueAt, timed: from.timed, dated: from.dated, changedAt: null, changedFrom: null, proposal: null }], promises: [] });
  }
  const r = row as FollowupRow;
  const from = r.changedFrom;
  if (!from) return false;
  return store.today.unschedule({ dated: [], promises: [{ ...promiseScheduleSnapshot(r), revision: r.revision - 1, dueAt: from.dueAt, timed: from.timed, dated: from.dated, changedAt: null, changedFrom: null, proposal: null }] });
}

async function later(store: ApplyStore, item: ItemIdentity, row: Row, until: number | null): Promise<boolean> {
  if (item.source === "wanted") return (await store.whatMatters.wanted.act([{ id: item.id, revision: row.revision, patch: { deferredUntil: until } }])) !== null;
  if (item.source === "promise" && item.kind === "awaiting") return until !== null && (await store.followups.update(item.id, row.revision, { state: "open", inboxState: "none", dueAt: until })) !== null;
  if (item.source === "promise" && item.kind !== "promise") return (await store.followups.update(item.id, row.revision, { state: "open", inboxState: "none", deferredUntil: until })) !== null;
  // a row's Later is its members' too, as What matters' Later
  const items = await rowItems(store, [{ source: item.source as "dated" | "promise", id: item.id, revision: row.revision }], false);
  if (!items) return false;
  const changes: ItemChanges = {
    dated: items.datedNow.map((r) => ({ id: r.id, revision: items.at.get(refKey({ source: "dated", id: r.id })) ?? r.revision, patch: { deferredUntil: until } })),
    promises: items.promisesNow.map((r) => ({ id: r.id, revision: items.at.get(refKey({ source: "promise", id: r.id })) ?? r.revision, patch: { state: "open" as const, inboxState: "none" as const, deferredUntil: until } })),
  };
  return (await store.today.act(changes)) !== null;
}

/** the requests (every reading) a promise of yours answers that its Done settled with it: still settled as answered */
async function answeredBy(store: ApplyStore, p: FollowupRow): Promise<DatedRow[]> {
  if (p.answers == null) return [];
  const asked = await store.dated.get(p.answers);
  if (!asked) return [];
  const { dated } = await store.today.members([asked.sameAs ?? refKey({ source: "dated", id: asked.id })]);
  return dated.filter((r) => r.state === "settled" && r.closedReason === ANSWERED_WITH_PROMISE);
}

/**
 * Another device's Reply ready used or dismissed (or its Undo) on the card verified here (`seen`: its row, state and
 * revision, A10), as the UI's transition: "changed" when the card moved since (a replacement: the act waits). The person's
 * Use and Dismiss reconcile both ways, the records' newest deciding (A9); back to ready only from one of them.
 */
export async function applyReplyAct(store: Pick<MailStore, "replies">, seen: PreparedReply, v: ReplyActValue): Promise<"applied" | "ignored" | "changed"> {
  const theirs = (s: ReplyState) => s === "used" || s === "dismissed";
  if (seen.state === v.state || (v.state === "ready" ? !theirs(seen.state) : seen.state !== "ready" && !theirs(seen.state))) return "ignored";
  return (await store.replies.transition(seen.threadId, { rowId: seen.rowId, state: seen.state, revision: seen.revision }, v.state)) ? "applied" : "changed";
}

// ───────────────────────────── the records ─────────────────────────────

export interface AiActsDeps {
  store: Pick<MailStore, "today" | "replies" | "syncRecords">;
  engine(): RecordsEngine | null;
  /** another device's act on a local item (`applyItemAct`, alone with What matters' matcher; its lists read again) */
  applyItem(item: ItemIdentity, value: ItemActValue): Promise<void>;
  /** another device's on the card verified here (`applyReplyAct`; the windows told); false: the card changed since (it waits) */
  applyReply(seen: PreparedReply, value: ReplyActValue): Promise<boolean>;
  now(): number;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

export class AiActsSync {
  private readonly recent = new Map<string, { hlc: string; value: ItemActValue; at: number }>();
  private chain: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(
    private readonly threads: SyncThreads,
    private readonly deps: AiActsDeps,
  ) {}

  stop(): void {
    this.stopped = true;
  }

  /** this Mac records acts now (else a command reads nothing extra for them) */
  get syncing(): boolean {
    return this.deps.engine() !== null;
  }

  /**
   * The person's act left these rows so: their records, for the command's own unit (null when this Mac doesn't sync, or none
   * has a stable key). A row the act left closed by anything but the person writes none.
   */
  async items(after: readonly { source: ItemSource; row: ItemNow }[]): Promise<SyncChange | null> {
    const engine = this.deps.engine();
    if (!engine || !after.length) return null;
    const ids = new Map((await this.deps.store.today.identities({ refs: after.map((a) => ({ source: a.source, id: a.row.id })) })).map((i) => [`${i.source}:${i.id}`, i]));
    const at = this.deps.now();
    const parts: (SyncChange | null)[] = [];
    for (const { source, row } of after) {
      const state = stateOf(source, row);
      const id = ids.get(`${source}:${row.id}`);
      if (!state || !id) continue;
      const ref = await this.threads.messageRef(id.messageId);
      if (!ref) continue;
      const value: ItemActValue = { src: source, kind: id.kind, day: id.day, at, ...state };
      const change = await engine.change(ACT_KIND, recordKey(ref.account, `${ref.msgKey}${PART}${itemPart(id)}`), { value: whole(value) }, { holds: ref.account, anchors: [ref.msgKey] });
      parts.push(change ? { ...change, mirror: (change.mirror ?? []).map((m) => ({ ...m, threadId: id.threadId })) } : null);
    }
    return joinChanges(parts);
  }

  /** Reply ready used, dismissed or back (`ready`): the card's record, keyed by the message it answers */
  async reply(answeringMessageId: number, state: ReplyActValue["state"]): Promise<SyncChange | null> {
    const engine = this.deps.engine();
    if (!engine) return null;
    const ref = await this.threads.messageRef(answeringMessageId);
    if (!ref) return null;
    const value: ReplyActValue = { src: "reply", state, at: this.deps.now() };
    const change = await engine.change(ACT_KIND, recordKey(ref.account, `${ref.msgKey}${PART}r`), { value }, { holds: ref.account, anchors: [ref.msgKey] });
    return change ? { ...change, mirror: (change.mirror ?? []).map((m) => ({ ...m, threadId: ref.threadId })) } : null;
  }

  /**
   * Hand to…: what a send's confirmation records of what its hand-off closes, made before the commit (`ops.complete`'s
   * `handed`): each item's key prepared now, its value (handed, to whom) when the commit knows. Null: no hand-off, or no sync.
   */
  async handedMaker(targetJson: string): Promise<HandedSync | null> {
    const engine = this.deps.engine();
    const h = engine ? handoffOfTarget(targetJson) : null;
    if (!engine || !h) return null;
    const items = await this.deps.store.today.identities({ refs: h.items.map((i) => ({ source: i.source, id: i.id })) });
    const prepared = new Map<string, { key: string; holds: string; anchors: string[]; threadId: number; id: ItemIdentity }>();
    for (const id of items) {
      const ref = await this.threads.messageRef(id.messageId);
      if (ref) prepared.set(`${id.source}:${id.id}`, { key: recordKey(ref.account, `${ref.msgKey}${PART}${itemPart(id)}`), holds: accountKey(ref.account), anchors: [ref.msgKey], threadId: id.threadId, id });
    }
    const make = await engine.recordMaker(ACT_KIND);
    if (!make || !prepared.size) return null;
    const at = this.deps.now();
    return (closed, to) =>
      make(
        closed.flatMap((i) => {
          const p = prepared.get(`${i.source}:${i.id}`);
          return p ? [{ key: p.key, holds: p.holds, anchors: p.anchors, threadId: p.threadId, value: whole({ src: p.id.source, kind: p.id.kind, day: p.id.day, at, state: "handed", to }) }] : [];
        }),
      );
  }

  /** a command committed a change: it's pushed shortly */
  written(change: SyncChange | null): void {
    if (change) this.deps.engine()?.changed();
  }

  adapter(): KindAdapter {
    return {
      kind: ACT_KIND,
      family: null,
      thread: 2,
      ttlMs: ACT_TTL_MS,
      // the item's state, whole: nothing of an older act stays in a newer one
      whole: true,
      applyRemote: (change, ctx) => this.apply(change, ctx.acct),
    };
  }

  /**
   * After the reader wrote these messages' items (never inside its commit): the acts waiting for them land now, unless they
   * waited past seven days. Queued one at a time; nothing while this Mac doesn't sync.
   */
  extracted(messageIds: readonly number[]): Promise<void> {
    if (this.stopped || !this.deps.engine() || !messageIds.length) return this.chain;
    const run = this.chain.then(() => this.land(messageIds));
    this.chain = run.catch((error: unknown) => this.deps.log("warn", "records sync: acts waiting for their rows couldn't be applied", error instanceof Error ? error.name : error));
    return this.chain;
  }

  private async land(messageIds: readonly number[]): Promise<void> {
    const engine = this.deps.engine();
    if (!engine || this.stopped) return;
    const keys: string[] = [];
    for (const id of messageIds) {
      const ref = await this.threads.messageRef(id);
      if (ref) keys.push(ref.msgKey);
    }
    if (!keys.length) return;
    const now = this.deps.now();
    // newest first (G7): an item's newest act lands, and its older ones then fold into it rather than over it
    const waiting = (await this.deps.store.syncRecords.waiting(engine.acct, keys)).sort((a, b) => (a.hlc < b.hlc ? 1 : a.hlc > b.hlc ? -1 : 0));
    for (const r of waiting) {
      if (r.kind !== ACT_KIND || r.deleted || this.stopped || this.deps.engine() !== engine) continue;
      // past its week it's dropped silently: the mirror's own bound takes it away
      if (now - r.updatedAt > ACT_WAIT_MS) continue;
      try {
        const result = await this.apply({ key: r.key, value: r.value, deleted: r.deleted, hlc: r.hlc, holds: r.holds, anchors: r.anchors }, engine.acct);
        if (result.threadId != null) await this.deps.store.syncRecords.bindThread(engine.acct, r.kind, r.key, result.threadId);
      } catch (error) {
        if (!(error instanceof InvalidRecord)) throw error;
      }
    }
  }

  /** a pulled act (or one waiting): its message and item here, folded with every act on the item, newest first; else it waits */
  private async apply(change: Pick<RemoteChange, "key" | "value" | "deleted" | "hlc" | "holds" | "anchors">, acct: string): Promise<ApplyResult> {
    const key = parseActKey(change.key);
    const value = change.deleted ? null : readAct(parse(change.value));
    const account = key ? accountOfKey(key.account) : null;
    if (!key || !value || !account || (change.holds && change.holds !== key.account) || (value.src === "reply") !== (key.src === "reply") || (value.src !== "reply" && value.src !== key.src)) throw new InvalidRecord();
    const hit = await this.threads.resolveMessage({ key: recordKey(account, key.msgKey), holds: change.holds });
    if (!hit) return this.waits();
    if (value.src === "reply") {
      const row = await this.deps.store.replies.get(hit.threadId);
      if (!row || row.answeringMessageId !== hit.messageId) return this.waits();
      // on the card just verified, never one that replaced it meanwhile (A10)
      if (!(await this.deps.applyReply(row, value))) return this.waits();
      return { threadId: hit.threadId };
    }
    const items = await this.deps.store.today.identities({ messageIds: [hit.messageId] });
    const item = matchItem(items, { src: value.src, item: key.item, hash: key.hash }, value);
    if (!item) return this.waits();
    // every act on the item, newest first: the mirror's bound to its thread, and those applied this page
    let best: { hlc: string; value: ItemActValue } = { hlc: change.hlc, value };
    for (const r of await this.deps.store.syncRecords.byThread(acct, hit.threadId)) {
      if (r.kind !== ACT_KIND || r.deleted || r.hlc <= best.hlc) continue;
      const k = parseActKey(r.key);
      const v = k && k.msgKey === key.msgKey && k.src !== "reply" ? readAct(parse(r.value)) : null;
      if (v && v.src !== "reply" && matchItem(items, { src: v.src, item: k!.item, hash: k!.hash }, v) === item) best = { hlc: r.hlc, value: v };
    }
    const slot = `${item.source}:${item.id}`;
    const recent = this.fresh(slot);
    if (recent && recent.hlc > best.hlc) best = recent;
    this.note(slot, best);
    await this.deps.applyItem(item, best.value);
    return { threadId: hit.threadId };
  }

  private waits(): ApplyResult {
    this.threads.pruneSoon();
    return { threadId: null };
  }

  private note(slot: string, r: { hlc: string; value: ItemActValue }): void {
    if (this.recent.size >= RECENT_MAX) this.recent.clear();
    this.recent.set(slot, { ...r, at: performance.now() });
  }

  private fresh(slot: string): { hlc: string; value: ItemActValue } | null {
    const r = this.recent.get(slot);
    if (!r) return null;
    if (performance.now() - r.at <= RECENT_MS) return r;
    this.recent.delete(slot);
    return null;
  }
}

/** every field present (a missing one would keep the mirror's older value when the engine writes onto it) */
function whole(v: ItemActValue): Record<string, unknown> {
  return v.state === "open" ? { ...v, to: null } : v.state === "handed" ? { ...v, until: null, sched: null } : { ...v, until: null, sched: null, to: null };
}

import { dayKeyOf, displayBucket, todayCounted, waitingDoneLineId, type DigestRow, type FeedRowId, type HistoryOutcome, type ItemRef, type NotNewsletter, type ThreadDetail, type ThreadSummary, type TodayCounts, type TodayHistoryItem, type TodayItem, type TodayList, type TodaySection, type WaitingDoneRef } from "@terno/core";
import { RpcError, RpcServer, type Handlers, type ThreadPage } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { daysFromSnapshot, shiftDays } from "./shift";

/**
 * Plan 375 §1: the phone's other end until the engine runs on it (plan 370, Stage 1). An `RpcServer` serving the methods the
 * phone's screens call from the demo account's snapshot (`snapshot.json`, made by `pnpm --filter @terno/mobile
 * demo:snapshot` from the real engine), moved to today. What the person does is kept in memory as a record beside the
 * snapshot, never by editing it (Astra's review): each thread's read, Inbox and star state, and each What matters row's
 * Done, Remove or Later. Every answer is worked out from the two, so the header's numbers, the newsletters' rows and a
 * Later that's come back are right whatever happened in between, and an Undo restores only what its own act set (refused as
 * STALE when something newer replaced it). Any other method fails as an unknown one. Stage 1 puts `BackendCore` here and
 * the screens don't change.
 */

export interface DemoSnapshot {
  version: 1;
  /** the fixed clock it was taken at, in `SNAPSHOT_ZONE` */
  now: number;
  today: TodayList;
  inbox: ThreadPage;
  threads: Record<string, ThreadDetail>;
}

interface ThreadState {
  unread: boolean;
  inInbox: boolean;
  starred: boolean;
}

/** What the person did to a row: Done or Remove (with its line in Earlier, none for a waiting row's Remove) or Later. */
interface RowAct {
  state: "done" | "dismissed" | "removed" | "later";
  until?: number;
  line?: TodayHistoryItem;
  /** this act's number: an Undo whose act was replaced since is refused */
  seq: number;
}

/** A row of the snapshot and the section it's in. */
interface Placed {
  section: TodaySection;
  item: TodayItem;
}

/** How many Undos are kept, as the backend's `UNDO_KEPT`: the oldest goes past it. */
export const UNDOS_KEPT = 50;

const ZERO: TodayCounts = { missed: 0, today: 0, waiting: 0, overdue: 0 };

/**
 * What a row adds to the header's numbers (`todayCounted`: Missed and Today's, Plans' kinds never). A promise in Waiting on
 * you is one broken and needed on a day ahead (the projection's `broken === "ahead"`: a promise is never `waitsOnYou`), so
 * also overdue.
 */
function countRow(counts: TodayCounts, section: TodaySection, item: TodayItem): void {
  if (!todayCounted(section.kind, item.why)) return;
  if (section.kind === "missed") counts.missed++;
  else if (section.part === "waiting") {
    counts.waiting++;
    if (item.why.kind === "promise") counts.overdue++;
  } else counts.today++;
}

export function createDemoServer(snapshot: DemoSnapshot, clock: () => number = Date.now): RpcServer {
  const start = clock();
  const data = shiftDays(snapshot, daysFromSnapshot(snapshot.now, start), dayKeyOf(start));
  const base = data.today;
  const rows = new Map<FeedRowId, Placed>(base.sections.flatMap((section) => section.items.map((item) => [item.id, { section, item }] as const)));
  const details = new Map(Object.values(data.threads).map((d) => [d.thread.id, d]));
  const summaries = new Map<number, ThreadSummary>();
  for (const d of details.values()) summaries.set(d.thread.id, d.thread);
  for (const t of data.inbox.items) summaries.set(t.id, t);
  const inboxOrder = data.inbox.items.map((t) => t.id);
  const threads = new Map<number, ThreadState>();
  for (const t of summaries.values()) threads.set(t.id, { unread: t.unread, inInbox: t.inInbox ?? true, starred: t.starred });
  const acts = new Map<FeedRowId, RowAct>();
  /** the act that set each thread's field last ("id:field"): an Undo puts back only what its own act still holds */
  const fieldOwner = new Map<string, number>();
  /** each row's revision as drawn: the snapshot's, plus one for every act and Undo on it since */
  const bumps = new Map<FeedRowId, number>();
  const bump = (id: FeedRowId) => bumps.set(id, (bumps.get(id) ?? 0) + 1);
  /** a row's reasons at its live revision: what its next act must name (an act at an older one is STALE) */
  const drawnWhy = (item: TodayItem): TodayItem["why"] => {
    const b = bumps.get(item.id);
    if (!b) return item.why;
    const why = item.why;
    return {
      ...why,
      ...(why.item ? { item: { ...why.item, revision: why.item.revision + b } } : {}),
      ...(why.promise ? { promise: { ...why.promise, revision: why.promise.revision + b } } : {}),
      ...(why.reply ? { reply: { ...why.reply, rev: why.reply.rev + b } } : {}),
    };
  };
  /** senders said not to be newsletters, by address */
  const notNewsletters = new Map<string, NotNewsletter>();
  let seq = 0;

  // ── Undo ──

  const undos = new Map<string, () => number>();
  let nextUndo = 1;
  const keepUndo = (run: () => number): string => {
    const id = String(nextUndo++);
    undos.set(id, run);
    while (undos.size > UNDOS_KEPT) undos.delete(undos.keys().next().value!);
    return id;
  };
  /** runs it; it's spent only once it worked (a STALE one can be retried when its act is back: Astra's review) */
  const runUndo = (undoId: string | number): number => {
    const run = undos.get(String(undoId));
    if (!run) throw new RpcError("NOT_FOUND", L("errors.undoGone"));
    const restored = run();
    undos.delete(String(undoId));
    return restored;
  };

  let server: RpcServer;
  const todayChanged = () => server.emit("todayChanged", {});
  const threadsChanged = (threadIds: number[]) => {
    server.emit("changed", { threadIds, views: true });
    // what What matters shows of them changes too (read ink, the newsletters' rows)
    todayChanged();
  };

  // ── threads ──

  /** a thread as it is now (read, archived, starred) */
  const live = <T extends ThreadSummary>(t: T): T => {
    const s = threads.get(t.id);
    return s ? { ...t, unread: s.unread, inInbox: s.inInbox, starred: s.starred } : t;
  };

  /**
   * Sets each thread's state, and an Undo that puts back what this act changed, field by field, where it's still what the
   * act set (a conversation archived, then read, then the archive undone: back in the Inbox, still read).
   */
  const setThreads = (ids: readonly number[], patch: Partial<ThreadState>): { affected: number; undoId: number | null } => {
    const before = new Map<number, Partial<ThreadState>>();
    const mine = ++seq;
    for (const id of new Set(ids)) {
      const s = threads.get(id);
      if (!s) continue;
      const was: Partial<ThreadState> = {};
      for (const k of Object.keys(patch) as (keyof ThreadState)[]) if (s[k] !== patch[k]) was[k] = s[k];
      if (!Object.keys(was).length) continue;
      before.set(id, was);
      threads.set(id, { ...s, ...patch });
      for (const k of Object.keys(was)) fieldOwner.set(`${id}:${k}`, mine);
    }
    if (!before.size) return { affected: 0, undoId: null };
    threadsChanged([...before.keys()]);
    // threads.undo names it by number
    const undoId = Number(
      keepUndo(() => {
        const restored: number[] = [];
        for (const [id, was] of before) {
          const back: Partial<ThreadState> = {};
          for (const k of Object.keys(was) as (keyof ThreadState)[]) {
            if (fieldOwner.get(`${id}:${k}`) !== mine) continue;
            back[k] = was[k];
            fieldOwner.delete(`${id}:${k}`);
          }
          if (!Object.keys(back).length) continue;
          threads.set(id, { ...threads.get(id)!, ...back });
          restored.push(id);
        }
        if (restored.length) threadsChanged(restored);
        return restored.length;
      }),
    );
    return { affected: before.size, undoId };
  };

  // ── What matters ──

  /** where a row is now: in its own place, or (put off) in Coming up until its time comes, then back in its own place */
  const ahead = (act: RowAct | undefined, now: number): act is RowAct & { until: number } => act?.state === "later" && act.until! > now;
  const shown = (act: RowAct | undefined, now: number): boolean => !act || (act.state === "later" && act.until! <= now);

  /** a row that's open (shown, or put off), to act on */
  const openRow = (match: (item: TodayItem) => boolean): Placed | null => {
    for (const p of rows.values()) {
      const act = acts.get(p.item.id);
      if (match(p.item) && (!act || act.state === "later")) return p;
    }
    return null;
  };

  const historyNow = (): TodayList["history"] => {
    const lines = [...acts.values()].flatMap((a) => (a.line ? [a.line] : []));
    lines.sort((a, b) => b.key.at - a.key.at);
    return { items: [...lines, ...(base.history?.items ?? [])].map((l) => ({ ...l, thread: live(l.thread) })), next: base.history?.next ?? null };
  };

  const digestNow = (): DigestRow | null => {
    const digest = base.digest;
    if (!digest) return null;
    const items = digest.items.filter((i) => !i.fromEmail || !notNewsletters.has(i.fromEmail.toLowerCase()));
    const inInbox = (id: number) => threads.get(id)?.inInbox === true;
    return {
      ...digest,
      items,
      // plan 161: of its rows, those in the Inbox and unread, and those in the Inbox but read
      liveIds: items.filter((i) => inInbox(i.threadId) && threads.get(i.threadId)!.unread).map((i) => i.threadId),
      readIds: items.filter((i) => inInbox(i.threadId) && !threads.get(i.threadId)!.unread).map((i) => i.threadId),
    };
  };

  /** the list as it is now: no empty section, every row where it is now, every thread as it is now, the numbers counted from what's shown */
  const todayNow = (): TodayList => {
    const now = clock();
    const today = dayKeyOf(now);
    const counts = { ...ZERO };
    const sections: TodaySection[] = base.sections.map((section) => {
      const items = section.items.filter((i) => shown(acts.get(i.id), now));
      for (const i of items) countRow(counts, section, i);
      return { ...section, items };
    });
    // put off and not back yet: in Coming up on its day, soonest first, as the projection draws it
    const putOff = [...rows.values()].flatMap((p) => {
      const act = acts.get(p.item.id);
      return ahead(act, now) ? [{ item: { ...p.item, why: { ...p.item.why, back: act.until } }, until: act.until }] : [];
    });
    putOff.sort((a, b) => a.until - b.until);
    for (const { item, until } of putOff) {
      const day = dayKeyOf(until);
      let section = sections.find((s) => s.kind === "comingUp" && s.day === day);
      if (!section) {
        section = { kind: "comingUp", day, bucket: displayBucket(day, today), items: [] };
        const after = sections.findIndex((s) => s.kind === "comingUp" && (s.day ?? "") > day);
        sections.splice(after < 0 ? sections.length : after, 0, section);
      }
      section.items.push(item);
    }
    return {
      ...base,
      now,
      counts,
      digest: digestNow(),
      history: historyNow(),
      sections: sections.filter((s) => s.items.length).map((s) => ({ ...s, items: s.items.map((i) => ({ ...i, thread: live(i.thread), why: drawnWhy(i) })) })),
    };
  };

  /** Done or Remove: the row's line at the top of Earlier */
  const lineOf = (item: TodayItem, outcome: HistoryOutcome, ref: ItemRef | WaitingDoneRef, src: 0 | 1 | 4): TodayHistoryItem => {
    const why = item.why;
    const waiting = ref.source === "waiting";
    return {
      id: waiting ? waitingDoneLineId(ref.messageId) : item.id,
      item: ref,
      thread: item.thread,
      key: { at: clock(), src, id: waiting ? ref.messageId : ref.id },
      outcome,
      kind: waiting ? "waiting" : (why.item?.kind ?? "promise"),
      text: why.text ?? "",
      ...(waiting ? { waiting: { who: item.thread.fromName || item.thread.fromEmail, subject: item.thread.subject, wrote: why.wrote === true } } : {}),
    };
  };

  /** Done, Remove or Later on a row, and its Undo: what the row was before this act, unless something replaced the act since */
  const act = (p: Placed, action: "done" | "dismiss" | "remove" | "later", until: number | undefined, ref: ItemRef | WaitingDoneRef, src: 0 | 1 | 4, changed: () => RpcError): string => {
    if (action === "later" && (until === undefined || until <= clock())) throw new RpcError("BAD_REQUEST", L("errors.dated.later"));
    const id = p.item.id;
    const prev = acts.get(id);
    const mine: RowAct =
      action === "later"
        ? { state: "later", until: until!, seq: ++seq }
        : action === "remove"
          ? // plan 216: Remove takes a waiting row off What matters only, no line in Earlier
            { state: "removed", seq: ++seq }
          : { state: action === "done" ? "done" : "dismissed", line: lineOf(p.item, action === "done" ? "done" : "dismissed", ref, src), seq: ++seq };
    acts.set(id, mine);
    bump(id);
    todayChanged();
    // what it replaced (a Later come back, then Done) is its Undo's alone: the live record holds no history
    return keepUndo(() => {
      if (acts.get(id)?.seq !== mine.seq) throw changed();
      if (prev) acts.set(id, prev);
      else acts.delete(id);
      bump(id);
      todayChanged();
      return 1;
    });
  };

  const datedChanged = () => new RpcError("STALE", L("errors.dated.changed"));
  const promiseChanged = () => new RpcError("STALE", L("errors.followups.changed"));

  const handlers: Partial<Handlers> = {
    "threads.list": ({ view }) => {
      if (view !== "inbox") throw new RpcError("BAD_REQUEST", L("mobile.demo.notHere"));
      return { items: inboxOrder.filter((id) => threads.get(id)?.inInbox).map((id) => live(summaries.get(id)!)), nextCursor: null };
    },
    "threads.search": ({ query }) => {
      const words = query.toLocaleLowerCase().split(/\s+/u).filter(Boolean);
      const hits = [...summaries.values()].filter((t) => {
        const d = details.get(t.id);
        const text = [t.subject, t.fromName, t.fromEmail, t.snippet, ...(d?.messages.flatMap((m) => [m.from.name, m.from.email, m.bodyText ?? m.snippet]) ?? [])].join("\n").toLocaleLowerCase();
        return words.length > 0 && words.every((w) => text.includes(w));
      });
      hits.sort((a, b) => b.lastDate - a.lastDate);
      return { items: hits.map(live), nextCursor: null, strategy: "demo", tookMs: 0, complete: true };
    },
    "threads.get": ({ threadId }) => {
      const d = details.get(threadId);
      if (!d) throw new RpcError("NOT_FOUND", L("errors.threadGone"));
      const s = threads.get(threadId)!;
      return { ...d, thread: live(d.thread), messages: d.messages.map((m) => ({ ...m, isRead: s.unread ? m.isRead : true })) };
    },
    "threads.act": ({ threadIds, action }) => {
      const patch: Partial<ThreadState> | null =
        action === "markRead" ? { unread: false } : action === "markUnread" ? { unread: true } : action === "archive" || action === "trash" ? { inInbox: false } : action === "moveToInbox" ? { inInbox: true } : action === "star" ? { starred: true } : action === "unstar" ? { starred: false } : null;
      if (!patch) throw new RpcError("BAD_REQUEST", L("mobile.demo.notHere"));
      return setThreads(threadIds, patch);
    },
    "threads.undo": ({ undoId }) => ({ restored: runUndo(undoId) }),

    "today.list": () => todayNow(),
    // the first page holds every line the demo has
    "today.history": () => ({ items: [], next: null }),
    "today.digest": () => digestNow(),
    "dated.act": ({ id, revision, action, until }) => {
      const p = openRow((i) => i.why.item?.id === id);
      if (!p || drawnWhy(p.item).item!.revision !== revision) throw datedChanged();
      return { undoId: act(p, action, until, { source: "dated", id }, 0, datedChanged), row: null };
    },
    "dated.undo": ({ undoId }) => (runUndo(undoId), { ok: true }),
    "followups.act": ({ id, revision, action, dueAt }) => {
      const p = openRow((i) => i.why.promise?.id === id);
      if (!p || drawnWhy(p.item).promise!.revision !== revision) throw promiseChanged();
      return { undoId: act(p, action, dueAt, { source: "promise", id }, 1, promiseChanged), row: null };
    },
    "followups.undo": ({ undoId }) => (runUndo(undoId), { ok: true }),
    "today.waitingAct": ({ threadId, since, message, rev, action, until }) => {
      const p = openRow((i) => i.why.kind === "waiting" && i.thread.id === threadId);
      const reply = p && drawnWhy(p.item).reply;
      if (!p || !reply || reply.since !== since || reply.message !== message || reply.rev !== rev) throw datedChanged();
      return { undoId: act(p, action, until, { source: "waiting", messageId: reply.message }, 4, datedChanged) };
    },
    "today.waitingUndo": ({ undoId }) => (runUndo(undoId), { ok: true }),
    "today.digestArchive": ({ items }) => {
      // plan 145: only what's still in the Inbox and unread, as it is now (one read since the list was drawn stays)
      // and never a sender said not to be a newsletter meanwhile (plan 166), each thread once
      const shown = new Set(digestNow()?.items.map((i) => i.threadId));
      const ids = [...new Set(items.map((i) => i.threadId))].filter((id) => shown.has(id) && threads.get(id)?.inInbox && threads.get(id)!.unread);
      const { undoId } = setThreads(ids, { inInbox: false });
      return { undoId, archived: ids.length, archivedIds: ids, changed: 0, spared: new Set(items.map((i) => i.threadId)).size - ids.length };
    },
    "today.notNewsletter": ({ senders }) => {
      const added: NotNewsletter[] = [];
      for (const { email, name } of senders) {
        const key = email.toLowerCase();
        if (notNewsletters.has(key)) continue;
        const entry = { id: `${key}@${clock()}`, email, name: name.slice(0, 200), at: clock() };
        notNewsletters.set(key, entry);
        added.push(entry);
      }
      if (added.length) todayChanged();
      return { added, evicted: [] };
    },
    "today.newsletterAgain": ({ email, id }) => {
      const entry = notNewsletters.get(email.toLowerCase());
      // an Undo names its own entry: one said again since isn't its to take off
      if (!entry || (id !== undefined && entry.id !== id)) return { removed: null };
      notNewsletters.delete(email.toLowerCase());
      todayChanged();
      return { removed: entry };
    },
  };
  server = new RpcServer(handlers);
  return server;
}

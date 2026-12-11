import { dayKeyOf, displayBucket, todayCounted, waitingDoneLineId, type DigestItem, type HistoryOutcome, type ItemRef, type NotNewsletter, type ThreadDetail, type ThreadSummary, type TodayHistoryItem, type TodayItem, type TodayList, type TodaySection, type WaitingDoneRef } from "@terno/core";
import { RpcError, RpcServer, type Handlers, type ThreadPage } from "@terno/core/rpc";
import { daysBetween, shiftDays } from "./shift";

/**
 * Plan 375 §1: the phone's other end until the engine runs on it (plan 370, Stage 1). An `RpcServer` serving the methods the
 * phone's screens call from the demo account's snapshot (`snapshot.json`, made by `pnpm --filter @terno/mobile
 * demo:snapshot` from the real engine), moved to today, keeping what the person does in memory: read state, Archive, Done,
 * Later and Remove, each with an exact Undo. Any other method fails as an unknown one. Stage 1 puts `BackendCore` here and
 * the screens don't change.
 */

export interface DemoSnapshot {
  version: 1;
  /** the fixed clock it was taken at */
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

/** Where a row was taken from, to put it back there exactly. */
interface Place {
  section: TodaySection;
  index: number;
  item: TodayItem;
}

type Counts = TodayList["counts"];

const stale = () => new RpcError("STALE", "It changed meanwhile.");

export function createDemoServer(snapshot: DemoSnapshot, clock: () => number = Date.now): RpcServer {
  const start = clock();
  const data = shiftDays(snapshot, daysBetween(snapshot.now, start), dayKeyOf(start));
  const list: TodayList = { ...data.today, now: start };
  const details = new Map(Object.values(data.threads).map((d) => [d.thread.id, d]));
  const summaries = new Map<number, ThreadSummary>();
  for (const d of details.values()) summaries.set(d.thread.id, d.thread);
  for (const t of data.inbox.items) summaries.set(t.id, t);
  const inboxOrder = data.inbox.items.map((t) => t.id);
  const state = new Map<number, ThreadState>();
  for (const t of summaries.values()) state.set(t.id, { unread: t.unread, inInbox: t.inInbox ?? true, starred: t.starred });

  const undos = new Map<string, () => void>();
  let nextUndo = 1;
  const keepUndo = (run: () => void): string => {
    const id = String(nextUndo++);
    undos.set(id, run);
    return id;
  };
  const runUndo = (undoId: string | number): void => {
    const run = undos.get(String(undoId));
    if (!run) throw new RpcError("NOT_FOUND", "That can't be undone any more.");
    undos.delete(String(undoId));
    run();
  };

  /** a thread as it is now (read, archived, starred) */
  const live = <T extends ThreadSummary>(t: T): T => {
    const s = state.get(t.id);
    return s ? { ...t, unread: s.unread, inInbox: s.inInbox, starred: s.starred } : t;
  };

  let server: RpcServer;
  const threadsChanged = (threadIds: number[]) => {
    server.emit("changed", { threadIds, views: true });
    // what What matters shows of them changes too (read ink, a conversation archived)
    server.emit("todayChanged", {});
  };
  const todayChanged = () => server.emit("todayChanged", {});

  /** sets each thread's state, and an Undo that puts back exactly what each had */
  const setThreads = (ids: readonly number[], patch: Partial<ThreadState>): { affected: number; undoId: number | null } => {
    const before = new Map<number, ThreadState>();
    for (const id of ids) {
      const s = state.get(id);
      if (!s) continue;
      before.set(id, { ...s });
      state.set(id, { ...s, ...patch });
    }
    if (!before.size) return { affected: 0, undoId: null };
    threadsChanged([...before.keys()]);
    // threads.undo names it by number
    const undoId = Number(
      keepUndo(() => {
        for (const [id, s] of before) state.set(id, s);
        threadsChanged([...before.keys()]);
      }),
    );
    return { affected: before.size, undoId };
  };

  // ── What matters ──

  const find = (match: (item: TodayItem) => boolean): Place | null => {
    for (const section of list.sections) {
      const index = section.items.findIndex(match);
      if (index >= 0) return { section, index, item: section.items[index]! };
    }
    return null;
  };

  /** what a row adds to the header's numbers (`todayCounted`: Missed and Today's, Plans' kinds never) */
  const share = (section: TodaySection, item: TodayItem): Partial<Counts> =>
    !todayCounted(section.kind, item.why) ? {} : section.kind === "missed" ? { missed: 1 } : section.part === "waiting" ? { waiting: 1 } : { today: 1 };
  const count = (by: Partial<Counts>, sign: 1 | -1) => {
    list.counts = { ...list.counts };
    for (const k of ["missed", "today", "waiting"] as const) list.counts[k] = Math.max(0, list.counts[k] + sign * (by[k] ?? 0));
    list.counts.overdue = Math.min(list.counts.overdue, list.counts.waiting);
  };

  const take = (p: Place): void => {
    p.section.items.splice(p.index, 1);
    count(share(p.section, p.item), -1);
  };
  const putBack = (p: Place): void => {
    if (!list.sections.includes(p.section)) list.sections.push(p.section);
    p.section.items.splice(Math.min(p.index, p.section.items.length), 0, p.item);
    count(share(p.section, p.item), 1);
  };

  /** Later: the row joins Coming up on its day (a section of its own, in day order), back then */
  const putOff = (p: Place, until: number): (() => void) => {
    const day = dayKeyOf(until);
    let section = list.sections.find((s) => s.kind === "comingUp" && s.day === day);
    const made = !section;
    if (!section) {
      section = { kind: "comingUp", day, bucket: displayBucket(day, dayKeyOf(clock())), items: [] };
      const after = list.sections.findIndex((s) => s.kind === "comingUp" && (s.day ?? "") > day);
      list.sections.splice(after < 0 ? list.sections.length : after, 0, section);
    }
    const moved: TodayItem = { ...p.item, why: { ...p.item.why, back: until } };
    section.items.push(moved);
    return () => {
      const s = section!;
      s.items.splice(s.items.indexOf(moved), 1);
      if (made && !s.items.length) list.sections.splice(list.sections.indexOf(s), 1);
    };
  };

  /** Done or Remove: the row's line at the top of Earlier */
  const close = (p: Place, outcome: HistoryOutcome, ref: ItemRef | WaitingDoneRef, src: 0 | 1 | 4): (() => void) => {
    const { item } = p;
    const why = item.why;
    const waiting = ref.source === "waiting";
    const line: TodayHistoryItem = {
      id: waiting ? waitingDoneLineId(ref.messageId) : item.id,
      item: ref,
      thread: item.thread,
      key: { at: clock(), src, id: waiting ? ref.messageId : ref.id },
      outcome,
      kind: waiting ? "waiting" : (why.item?.kind ?? "promise"),
      text: why.text ?? "",
      ...(waiting ? { waiting: { who: item.thread.fromName || item.thread.fromEmail, subject: item.thread.subject, wrote: why.wrote === true } } : {}),
    };
    list.history = { items: [line, ...(list.history?.items ?? [])], next: list.history?.next ?? null };
    return () => {
      if (list.history) list.history = { ...list.history, items: list.history.items.filter((l) => l !== line) };
    };
  };

  /** Done, Remove or Later on a row, and its exact Undo */
  const act = (p: Place, action: "done" | "dismiss" | "later", until: number | undefined, ref: ItemRef | WaitingDoneRef | null, src: 0 | 1 | 4): string => {
    if (action === "later" && until === undefined) throw new RpcError("BAD_REQUEST", "Later needs a moment.");
    take(p);
    const back = action === "later" ? putOff(p, until!) : ref ? close(p, action === "done" ? "done" : "dismissed", ref, src) : () => {};
    todayChanged();
    return keepUndo(() => {
      back();
      putBack(p);
      todayChanged();
    });
  };

  /** the list as it is now: no empty section, every thread as it is now */
  const todayNow = (): TodayList => ({
    ...list,
    now: clock(),
    sections: list.sections.filter((s) => s.items.length).map((s) => ({ ...s, items: s.items.map((i) => ({ ...i, thread: live(i.thread) })) })),
    ...(list.history ? { history: { ...list.history, items: list.history.items.map((l) => ({ ...l, thread: live(l.thread) })) } } : {}),
  });

  // ── newsletters ──

  const notNewsletters = new Map<string, { entry: NotNewsletter; items: { item: DigestItem; index: number }[] }>();

  const handlers: Partial<Handlers> = {
    "threads.list": ({ view }) => {
      if (view !== "inbox") throw new RpcError("BAD_REQUEST", "The demo has the Inbox only.");
      return { items: inboxOrder.filter((id) => state.get(id)?.inInbox).map((id) => live(summaries.get(id)!)), nextCursor: null };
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
      if (!d) throw new RpcError("NOT_FOUND", `thread ${threadId} not found`);
      const s = state.get(threadId)!;
      return { ...d, thread: live(d.thread), messages: d.messages.map((m) => ({ ...m, isRead: s.unread ? m.isRead : true })) };
    },
    "threads.act": ({ threadIds, action }) => {
      const patch: Partial<ThreadState> | null =
        action === "markRead" ? { unread: false } : action === "markUnread" ? { unread: true } : action === "archive" || action === "trash" ? { inInbox: false } : action === "moveToInbox" ? { inInbox: true } : action === "star" ? { starred: true } : action === "unstar" ? { starred: false } : null;
      if (!patch) throw new RpcError("BAD_REQUEST", `The demo can't ${action}.`);
      return setThreads(threadIds, patch);
    },
    "threads.undo": ({ undoId }) => {
      runUndo(undoId);
      return { restored: 1 };
    },

    "today.list": () => todayNow(),
    // the first page holds every line the demo has
    "today.history": () => ({ items: [], next: null }),
    "today.digest": () => todayNow().digest,
    "dated.act": ({ id, revision, action, until }) => {
      const p = find((i) => i.why.item?.id === id);
      if (!p) throw new RpcError("NOT_FOUND", "That item is gone.");
      if (p.item.why.item!.revision !== revision) throw stale();
      return { undoId: act(p, action, until, { source: "dated", id }, 0), row: null };
    },
    "dated.undo": ({ undoId }) => (runUndo(undoId), { ok: true }),
    "followups.act": ({ id, revision, action, dueAt }) => {
      const p = find((i) => i.why.promise?.id === id);
      if (!p) throw new RpcError("NOT_FOUND", "That promise is gone.");
      if (p.item.why.promise!.revision !== revision) throw stale();
      return { undoId: act(p, action, dueAt, { source: "promise", id }, 1), row: null };
    },
    "followups.undo": ({ undoId }) => (runUndo(undoId), { ok: true }),
    "today.waitingAct": ({ threadId, since, action, until }) => {
      const p = find((i) => i.why.kind === "waiting" && i.thread.id === threadId);
      if (!p) throw new RpcError("NOT_FOUND", "That conversation isn't waiting any more.");
      const reply = p.item.why.reply;
      if (!reply || reply.since !== since) throw stale();
      // plan 216: Remove takes it off What matters only, no line in Earlier
      return { undoId: act(p, action === "remove" ? "dismiss" : action, until, action === "remove" ? null : { source: "waiting", messageId: reply.message }, 4) };
    },
    "today.waitingUndo": ({ undoId }) => (runUndo(undoId), { ok: true }),
    "today.digestArchive": ({ items }) => {
      const ids = items.map((i) => i.threadId).filter((id) => state.get(id)?.inInbox);
      const digest = list.digest;
      const was = digest && { liveIds: digest.liveIds, readIds: digest.readIds };
      if (digest) list.digest = { ...digest, liveIds: digest.liveIds.filter((id) => !ids.includes(id)), readIds: digest.readIds?.filter((id) => !ids.includes(id)) };
      const { undoId } = setThreads(ids, { inInbox: false });
      // its Undo (threads.undo) puts the digest's rows back with the threads
      if (undoId !== null && was) {
        const threads = undos.get(String(undoId))!;
        undos.set(String(undoId), () => {
          threads();
          if (list.digest) list.digest = { ...list.digest, ...was };
        });
      }
      return { undoId, archived: ids.length, archivedIds: ids, changed: 0, spared: items.length - ids.length };
    },
    "today.notNewsletter": ({ senders }) => {
      const added: NotNewsletter[] = [];
      for (const { email, name } of senders) {
        const key = email.toLowerCase();
        if (notNewsletters.has(key) || !list.digest) continue;
        const items = list.digest.items.flatMap((item, index) => (item.fromEmail?.toLowerCase() === key ? [{ item, index }] : []));
        const entry = { id: `${key}@${clock()}`, email, name: name.slice(0, 200), at: clock() };
        notNewsletters.set(key, { entry, items });
        list.digest = { ...list.digest, items: list.digest.items.filter((i) => i.fromEmail?.toLowerCase() !== key) };
        added.push(entry);
      }
      if (added.length) todayChanged();
      return { added, evicted: [] };
    },
    "today.newsletterAgain": ({ email }) => {
      const kept = notNewsletters.get(email.toLowerCase());
      if (!kept) return { removed: null };
      notNewsletters.delete(email.toLowerCase());
      if (list.digest) {
        const items = [...list.digest.items];
        for (const { item, index } of kept.items) items.splice(Math.min(index, items.length), 0, item);
        list.digest = { ...list.digest, items };
      }
      todayChanged();
      return { removed: kept.entry };
    },
  };
  server = new RpcServer(handlers);
  return server;
}

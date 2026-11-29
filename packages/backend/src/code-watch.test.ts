import { describe, expect, it } from "vitest";
import { CODE_CLOCK_SKEW_MS, CodeWatch, type CodeWatchStart } from "./code-watch";

// Plan 304: one watch, on the owner's mailbox, ended every way it can end, leaving nothing behind.
const NOW = 1_800_000_000_000;

function setup(o: { stored?: { accountId: number; fromEmail: string; date: number; code: string }[] } = {}) {
  let now = NOW;
  const stored = [...(o.stored ?? [])];
  const timers = new Map<number, () => void>();
  let timerSeq = 0;
  const watches = new Map<string, number>();
  const found: [string, string][] = [];
  const ended: string[] = [];
  const syncs: number[] = [];
  const lookups: { accountId: number; fromEmail: string; since: number }[] = [];
  let hold: Promise<void> | null = null;
  const watch = new CodeWatch({
    lookup: async (p) => {
      lookups.push(p);
      if (hold) await hold;
      const hit = stored.filter((m) => m.accountId === p.accountId && m.fromEmail === p.fromEmail && m.date >= p.since).sort((a, b) => b.date - a.date)[0];
      return hit ? { code: hit.code } : null;
    },
    found: (clientId, code) => found.push([clientId, code]),
    ended: (clientId) => ended.push(clientId),
    syncNow: (accountId) => syncs.push(accountId),
    watch: (key, accountId) => watches.set(key, accountId),
    unwatch: (key) => watches.delete(key),
    now: () => now,
    setTimeout: (fn) => {
      const id = ++timerSeq;
      timers.set(id, fn);
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (t) => timers.delete(t as unknown as number),
  });
  const start = (over: Partial<CodeWatchStart> = {}) => watch.start({ clientId: "win-1", accountId: 7, fromEmail: "signin@staging.terno.app", sentAt: now, until: now + 10 * 60_000, ...over });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  /** nothing left: no watch, no timer, no QuickChecks registration */
  const empty = () => expect({ watching: watch.watching, timers: timers.size, watches: watches.size }).toEqual({ watching: false, timers: 0, watches: 0 });
  return {
    watch,
    start,
    settle,
    empty,
    found,
    ended,
    syncs,
    lookups,
    stored,
    timers,
    watches,
    advance: (ms: number) => (now += ms),
    fire: () => [...timers.values()].forEach((fn) => fn()),
    holdLookups: () => {
      let release!: () => void;
      hold = new Promise((r) => (release = r));
      return () => {
        hold = null;
        release();
      };
    },
  };
}

describe("plan 304: the code watch", () => {
  it("finds a code already stored when it starts (it came while the window asked) and syncs the account once", async () => {
    const s = setup({ stored: [{ accountId: 7, fromEmail: "signin@staging.terno.app", date: NOW, code: "482913" }] });
    expect(s.start()).toBe(true);
    expect(s.syncs).toEqual([7]);
    await s.settle();
    expect(s.found).toEqual([["win-1", "482913"]]);
    s.watch.end();
    s.empty();
  });

  it("Codex review #1, #5: each new code goes once; a later one (the real one after a stale or forged one) still comes", async () => {
    const s = setup({ stored: [{ accountId: 7, fromEmail: "signin@staging.terno.app", date: NOW, code: "111111" }] });
    s.start();
    await s.settle();
    s.watch.changed(7);
    await s.settle();
    expect(s.found).toEqual([["win-1", "111111"]]);
    s.stored.push({ accountId: 7, fromEmail: "signin@staging.terno.app", date: NOW + 20_000, code: "222222" });
    s.watch.changed(7);
    await s.settle();
    expect(s.found).toEqual([["win-1", "111111"], ["win-1", "222222"]]);
    s.watch.end();
    s.empty();
  });

  it("Codex review #8: a lookup answering after the code's expiry (its timer not run yet) hands nothing over and ends", async () => {
    const s = setup();
    const release = s.holdLookups();
    s.start();
    s.stored.push({ accountId: 7, fromEmail: "signin@staging.terno.app", date: NOW, code: "333333" });
    s.advance(10 * 60_000);
    release();
    await s.settle();
    expect(s.found).toEqual([]);
    expect(s.ended).toEqual(["win-1"]);
    s.empty();
  });

  it("Codex review #6: the window hears when its watch ends, unless it asked", async () => {
    const s = setup();
    s.start();
    s.watch.stop("win-1");
    expect(s.ended).toEqual([]);
    s.start();
    // replaced by another window: the first hears
    s.start({ clientId: "win-2" });
    expect(s.ended).toEqual(["win-1"]);
    // the deadline, and an end from elsewhere (an owner change, the code taken)
    s.fire();
    expect(s.ended).toEqual(["win-1", "win-2"]);
    s.empty();
  });

  it("asks the store only when the owner's account changes: another account's change costs nothing", async () => {
    const s = setup();
    s.start();
    await s.settle();
    expect(s.lookups).toHaveLength(1);
    s.watch.changed(99);
    await s.settle();
    expect(s.lookups).toHaveLength(1);
    s.stored.push({ accountId: 7, fromEmail: "signin@staging.terno.app", date: NOW + 30_000, code: "105227" });
    s.watch.changed(7);
    await s.settle();
    expect(s.found).toEqual([["win-1", "105227"]]);
    s.watch.end();
    s.empty();
  });

  it("matches the sender in any case, and looks back only the clock skew before the send", async () => {
    const s = setup({ stored: [{ accountId: 7, fromEmail: "signin@staging.terno.app", date: NOW - CODE_CLOCK_SKEW_MS - 1, code: "111111" }] });
    s.start({ fromEmail: "SignIn@Staging.Terno.app" });
    await s.settle();
    expect(s.lookups[0]).toEqual({ accountId: 7, fromEmail: "signin@staging.terno.app", since: NOW - CODE_CLOCK_SKEW_MS });
    expect(s.found).toEqual([]);
    expect(s.watch.watching).toBe(true);
    s.watch.end();
    s.empty();
  });

  it("one lookup at a time: changes meanwhile make one more, not one each", async () => {
    const s = setup();
    const release = s.holdLookups();
    s.start();
    for (let i = 0; i < 20; i++) s.watch.changed(7);
    release();
    await s.settle();
    await s.settle();
    expect(s.lookups.length).toBe(2);
    s.watch.end();
    s.empty();
  });

  it("a new start (Resend, another window) ends the one before: never two", async () => {
    const s = setup();
    s.start();
    s.start({ clientId: "win-2" });
    expect(s.watches.size).toBe(1);
    expect(s.timers.size).toBe(1);
    s.stored.push({ accountId: 7, fromEmail: "signin@staging.terno.app", date: NOW, code: "333444" });
    s.watch.changed(7);
    await s.settle();
    expect(s.found).toEqual([["win-2", "333444"]]);
    s.watch.end();
    s.empty();
  });

  it("ends, leaving nothing, on: the field going away, the window's disconnect, the deadline, an owner change, the backend stopping", async () => {
    for (const end of ["stop", "disconnected", "deadline", "end", "stopAll"] as const) {
      const s = setup();
      s.start();
      await s.settle();
      if (end === "stop") s.watch.stop("win-1");
      else if (end === "disconnected") s.watch.disconnected("win-1");
      else if (end === "deadline") s.fire();
      else if (end === "end") s.watch.end();
      else s.watch.stopAll();
      s.empty();
      // a code arriving after it ended goes to nobody
      s.stored.push({ accountId: 7, fromEmail: "signin@staging.terno.app", date: NOW, code: "999000" });
      s.watch.changed(7);
      await s.settle();
      expect(s.found, end).toEqual([]);
    }
  });

  it("another window's field going away doesn't end this one's watch", async () => {
    const s = setup();
    s.start({ clientId: "win-2" });
    s.watch.stop("win-1");
    s.watch.disconnected("win-1");
    expect(s.watch.watching).toBe(true);
    s.watch.end();
    s.empty();
  });

  it("a lookup answering after the watch ended (or was replaced) hands nothing over", async () => {
    const s = setup({ stored: [{ accountId: 7, fromEmail: "signin@staging.terno.app", date: NOW, code: "123123" }] });
    const release = s.holdLookups();
    s.start();
    s.watch.stop("win-1");
    release();
    await s.settle();
    expect(s.found).toEqual([]);
    s.empty();
  });

  it("an expired code, or a stopped backend, starts nothing", () => {
    const s = setup();
    expect(s.start({ until: NOW })).toBe(false);
    s.empty();
    s.watch.stopAll();
    expect(s.start()).toBe(false);
    s.empty();
    expect(s.syncs).toEqual([]);
  });
});

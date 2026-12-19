import type { Account } from "@terno/core";
import type { CalendarRecord, MailStore } from "@terno/store";
import { describe, expect, it, vi } from "vitest";
import { CalendarOutbox } from "./outbox";
import { RemoteCalendars, type RemoteAdapter, type RemoteHost } from "./remote";

const gmail = { id: 1, kind: "gmail", email: "sam@gmail.com" } as Account;
const outlook = { id: 2, kind: "outlook", email: "kim@outlook.com" } as Account;
const imap = { id: 3, kind: "imap", email: "lee@example.com" } as Account;

const later = () => new Promise((r) => setTimeout(r, 0));

function setup(o: { on?: boolean; accounts?: Account[]; grants?: Record<string, unknown>; background?: (accountId: number) => boolean } = {}) {
  const settings = new Map<string, unknown>(o.grants ? [["calendar.grants", o.grants]] : []);
  let now = 1_000_000;
  let on = o.on ?? true;
  let accounts = o.accounts ?? [gmail, outlook, imap];
  const store = { accounts: { config: async () => ({ config: { tenant: "consumers" } }) }, settings: { get: async (k: string, d: unknown) => (settings.has(k) ? settings.get(k) : d), set: async (k: string, v: unknown) => void settings.set(k, structuredClone(v)) } } as unknown as MailStore;
  const changed = vi.fn(async () => {});
  const tokens = vi.fn(async () => ({ token: async () => "t", invalidate() {} }));
  const host: RemoteHost = { outbox: new CalendarOutbox(store), store, now: () => now, uuid: () => "u", yieldTurn: async () => void (await later()), write: (fn) => fn(), enabled: async () => on, accounts: async () => accounts, tokens, changed, dropMirrors: async () => 0,
    keepAside: async () => {}, background: async (id) => o.background?.(id) ?? true, log() {} };
  const syncs: { accountId: number; live: () => boolean; release: (r?: { changed?: boolean; more?: boolean } | Error) => void }[] = [];
  const adapter = (provider: "google" | "outlook", accountKind: Account["kind"], refreshScopes: string[] = []): RemoteAdapter => ({
    provider, accountKind, refreshScopes,
    sync: (h, accountId) => new Promise((resolve, reject) => {
      syncs.push({ accountId, live: h.live, release: (r) => (r instanceof Error ? reject(r) : resolve({ changed: r?.changed ?? false, more: r?.more ?? false })) });
    }),
    failure: (e) => (e as Error & { f?: ReturnType<RemoteAdapter["failure"]> }).f ?? { kind: "other" },
  });
  const remote = new RemoteCalendars(host, [adapter("google", "gmail"), adapter("outlook", "outlook", ["Calendars.ReadWrite"])]);
  const fail = (f: ReturnType<RemoteAdapter["failure"]>) => Object.assign(new Error("x"), { f });
  return {
    remote, settings, syncs, changed, tokens, fail,
    advance: (ms: number) => (now += ms),
    off: () => (on = false),
    set: (a: Account[]) => (accounts = a),
  };
}

describe("connected calendars (plan 475 stages 2–3)", () => {
  it("lists a connection for each Google and Outlook account (never IMAP), and keeps a grant across a restart", async () => {
    const t = setup();
    expect(await t.remote.connections()).toEqual([
      { accountId: 1, provider: "google", grant: "none", trouble: null, checkedAt: null },
      { accountId: 2, provider: "outlook", grant: "none", trouble: null, checkedAt: null },
    ]);
    await t.remote.setGrant(1, "granted");
    const again = setup({ grants: t.settings.get("calendar.grants") as Record<string, unknown> });
    await again.remote.load();
    expect(again.remote.grantOf(1)).toBe("granted");
    expect(again.remote.grantOf(2)).toBeNull();
  });

  it("a grant this build doesn't know reads as none (plan 267)", async () => {
    const t = setup({ grants: { "1": { state: "maybe", at: 1 }, "2": { state: "refused", at: 1 } } });
    await t.remote.load();
    expect(t.remote.grantOf(1)).toBeNull();
    expect(t.remote.grantOf(2)).toBe("refused");
  });

  it("nothing is read while Calendar is off, or for an account not connected", async () => {
    const t = setup({ on: false });
    await t.remote.setGrant(1, "granted");
    await t.remote.sync(1, true);
    t.remote.show("w", true);
    t.remote.tick();
    await later();
    const u = setup();
    await u.remote.sync(1, true);
    await u.remote.sync(3, true);
    expect([...t.syncs, ...u.syncs]).toEqual([]);
    expect(t.tokens).not.toHaveBeenCalled();
  });

  it("one sync at a time; asked again while it runs, once more after", async () => {
    const t = setup();
    await t.remote.setGrant(1, "granted");
    const first = t.remote.sync(1, true);
    await later();
    void t.remote.sync(1, true);
    void t.remote.sync(1, true);
    expect(t.syncs).toHaveLength(1);
    t.syncs[0]!.release({ changed: true });
    await first;
    await later();
    expect(t.syncs).toHaveLength(2);
    expect(t.changed).toHaveBeenCalledTimes(1);
  });

  it("abandons a queued calendar mutation when its deadline passes before sync finishes", async () => {
    const t = setup();
    await t.remote.setGrant(2, "granted");
    const read = t.remote.sync(2, true);
    await later();
    const deadline = new AbortController();
    const timer = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
    const pending = t.remote.manage({ accountId: 2 } as CalendarRecord, "create", "Trips");
    timer.mockRestore();
    deadline.abort();
    await expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
    t.syncs[0]!.release();
    await read;
    expect(t.tokens).toHaveBeenCalledTimes(1);
  });

  it("the tick reads every time while Calendar shows (within the quiet wait), and about every 15 minutes otherwise", async () => {
    const t = setup();
    await t.remote.setGrant(1, "granted");
    for (let i = 0; i < 21; i++) t.remote.tick();
    await later();
    expect(t.syncs).toHaveLength(0);
    t.remote.tick();
    await later();
    expect(t.syncs).toHaveLength(1);
    t.syncs[0]!.release();
    await later();
    // shown: at once, then not again within 30 s, then on the next tick after it
    t.advance(31_000);
    t.remote.show("w", true);
    await later();
    expect(t.syncs).toHaveLength(2);
    t.syncs[1]!.release();
    await later();
    t.remote.tick();
    await later();
    expect(t.syncs).toHaveLength(2);
    t.advance(40_000);
    t.remote.tick();
    await later();
    expect(t.syncs).toHaveLength(3);
    t.syncs[2]!.release();
    await later();
    // the window went: the tick goes quiet again
    t.remote.forget("w");
    t.advance(40_000);
    t.remote.tick();
    await later();
    expect(t.syncs).toHaveLength(3);
  });

  it("in the background, only an account with a change to send or an alert to come is read (Astra's stage 2 review #12)", async () => {
    const wants = new Set<number>();
    const t = setup({ background: (id) => wants.has(id) });
    await t.remote.setGrant(1, "granted");
    await t.remote.setGrant(2, "granted");
    for (let i = 0; i < 22; i++) t.remote.tick();
    await later();
    expect(t.syncs).toHaveLength(0);
    wants.add(2);
    for (let i = 0; i < 22; i++) t.remote.tick();
    await later();
    await later();
    expect(t.syncs.map((s) => s.accountId)).toEqual([2]);
    t.syncs[0]!.release();
    await later();
    // shown: every connected account, whatever it holds
    t.advance(31_000);
    t.remote.show("w", true);
    await later();
    await later();
    expect(t.syncs.slice(1).map((s) => s.accountId).sort()).toEqual([1, 2]);
  });

  it("a refusal marks only the calendar refused, and nothing is asked of it again until connected anew", async () => {
    const t = setup();
    await t.remote.setGrant(1, "granted");
    const run = t.remote.sync(1, true);
    await later();
    t.syncs[0]!.release(t.fail({ kind: "refused" }));
    await run;
    expect(t.remote.grantOf(1)).toBe("refused");
    expect(t.changed).toHaveBeenCalled();
    await t.remote.sync(1, true);
    expect(t.syncs).toHaveLength(1);
  });

  it("a quota refusal waits Google's Retry-After (or five minutes) and says so", async () => {
    const t = setup();
    await t.remote.setGrant(1, "granted");
    const run = t.remote.sync(1, true);
    await later();
    t.syncs[0]!.release(t.fail({ kind: "quota", retryAfterMs: 60_000 }));
    await run;
    expect((await t.remote.connections())[0]).toMatchObject({ grant: "granted", trouble: "quota" });
    await t.remote.sync(1, true);
    expect(t.syncs).toHaveLength(1);
    t.advance(61_000);
    const next = t.remote.sync(1, true);
    await later();
    t.syncs[1]!.release();
    await next;
    expect((await t.remote.connections())[0]).toMatchObject({ trouble: null, checkedAt: 1_061_000 });
  });

  it("disconnected, or Calendar turned off, while a sync reads: it writes nothing more", async () => {
    const t = setup();
    await t.remote.setGrant(1, "granted");
    await t.remote.setGrant(2, "granted");
    void t.remote.sync(1, true);
    void t.remote.sync(2, true);
    await later();
    expect(t.syncs.map((s) => s.live())).toEqual([true, true]);
    await t.remote.setGrant(1, null);
    expect(t.syncs.map((s) => s.live())).toEqual([false, true]);
    t.remote.off();
    expect(t.syncs[1]!.live()).toBe(false);
  });

  it("Microsoft's refresh asks the calendar's scope only once it's granted, and a grant without it is refused", async () => {
    const t = setup();
    await t.remote.load();
    expect(t.remote.refreshScopes(outlook)).toEqual([]);
    await t.remote.setGrant(2, "granted");
    expect(t.remote.refreshScopes(outlook)).toEqual(["Calendars.ReadWrite"]);
    expect(t.remote.refreshScopes(gmail)).toEqual([]);
    t.remote.observeGranted(outlook, ["Mail.ReadWrite", "https://graph.microsoft.com/calendars.readwrite"]);
    await later();
    expect(t.remote.grantOf(2)).toBe("granted");
    t.remote.observeGranted(outlook, ["Mail.ReadWrite", "Mail.Send"]);
    await later();
    expect(t.remote.grantOf(2)).toBe("refused");
    expect(t.remote.refreshScopes(outlook)).toEqual([]);
  });

  it("a removed account's grant goes with it", async () => {
    const t = setup();
    await t.remote.setGrant(1, "granted");
    await t.remote.setGrant(2, "refused");
    t.set([outlook]);
    await t.remote.accountsChanged();
    expect(t.settings.get("calendar.grants")).toEqual({ "2": expect.objectContaining({ state: "refused" }) });
  });
});

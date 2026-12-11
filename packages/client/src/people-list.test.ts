/** Plan 377 §5, Astra's step 5 review (3, 9, 11, 12, 13): People's list as a phone reads it. */
import type { PeopleList, PersonOpen } from "@terno/core";
import { describe, expect, it } from "vitest";
import { peopleListStore } from "./people-list";
import { allAccountsFilter, peopleRows } from "./people";

type Call = { method: string; params: Record<string, unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void };

function fake() {
  const calls: Call[] = [];
  const handlers = new Map<string, (p: unknown) => void>();
  const rpc = {
    call: (method: string, params: Record<string, unknown>) => new Promise((resolve, reject) => calls.push({ method, params, resolve, reject })),
    on: (event: string, h: (p: unknown) => void) => {
      handlers.set(event, h);
      return () => handlers.delete(event);
    },
  } as never;
  const emit = (event: string) => handlers.get(event)?.({});
  const pending = (method: string) => calls.filter((c) => c.method === method);
  return { rpc, calls, emit, pending };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const open = (key: string): PersonOpen => ({ key, email: `${key}@x.test`, name: key, items: [{ kind: "awaiting" } as never], since: 1 });
const list = (keys: string[], extra: Partial<PeopleList> = {}): PeopleList => ({ open: keys.map(open), everyone: keys.map((k) => ({ key: k, email: `${k}@x.test`, name: k, last: 5 }) as never), everyoneVersion: 3, index: "ready", ...extra });

describe("peopleListStore", () => {
  it("reads only while shown: events while away mark it stale, and showing it reads once (11)", async () => {
    const f = fake();
    const s = peopleListStore(f.rpc, () => ({}));
    f.emit("changed");
    f.emit("todayChanged");
    expect(f.calls).toHaveLength(0);
    s.show(true);
    expect(f.pending("people.list")).toHaveLength(1);
  });

  it("reads don't overlap, one more follows, and Everyone is asked back by its version (11)", async () => {
    const f = fake();
    const s = peopleListStore(f.rpc, () => ({}));
    s.show(true);
    f.emit("changed");
    f.emit("changed");
    expect(f.pending("people.list")).toHaveLength(1);
    f.calls[0]!.resolve(list(["a"]));
    await flush();
    expect(f.pending("people.list")).toHaveLength(2);
    expect(f.calls.at(-1)!.params.known).toBe(3);
    // Everyone left out (unchanged): the one held is kept
    f.calls.at(-1)!.resolve({ ...list(["a"]), everyone: undefined });
    await flush();
    expect(s.get().list?.everyone?.map((e) => e.key)).toEqual(["a"]);
  });

  it("while the index warms, one people.ready waits, then the list reads again (3)", async () => {
    const f = fake();
    const s = peopleListStore(f.rpc, () => ({}));
    s.show(true);
    f.calls[0]!.resolve(list([], { index: "warming", everyone: [] }));
    await flush();
    expect(f.pending("people.ready")).toHaveLength(1);
    f.pending("people.ready")[0]!.resolve({ index: "ready" });
    await flush();
    expect(f.pending("people.list")).toHaveLength(2);
  });

  it("a failed read keeps the rows and says so, until a read succeeds (13)", async () => {
    const f = fake();
    const s = peopleListStore(f.rpc, () => ({}));
    s.show(true);
    f.calls[0]!.resolve(list(["a"]));
    await flush();
    s.refresh();
    f.calls[1]!.reject(new Error("down"));
    await flush();
    expect(s.get()).toMatchObject({ failed: true, list: { open: [{ key: "a" }] } });
    s.refresh();
    f.calls[2]!.resolve(list(["a"]));
    await flush();
    expect(s.get().failed).toBe(false);
  });

  it("asks the scope it's given, and a new scope's first read sends no version (2)", async () => {
    const f = fake();
    let filter = {};
    const s = peopleListStore(f.rpc, () => filter);
    s.show(true);
    f.calls[0]!.resolve(list(["a"]));
    await flush();
    filter = { accounts: [2] };
    s.refresh();
    expect(f.calls[1]!.params).toEqual({ filter: { accounts: [2] } });
  });

  it("drops the last scope's rows the moment the scope changes, not when the new answer comes (plan 382, Astra's review, 12)", async () => {
    const f = fake();
    let filter = {};
    const s = peopleListStore(f.rpc, () => filter);
    s.show(true);
    f.calls[0]!.resolve(list(["a"]));
    await flush();
    // Retry in the same scope keeps what's there
    s.refresh();
    expect(s.get().list?.open.map((p) => p.key)).toEqual(["a"]);
    f.calls[1]!.resolve(list(["a"]));
    await flush();
    filter = { accounts: [2] };
    s.refresh();
    expect(s.get().list).toBeNull();
    f.calls[2]!.resolve(list(["b"]));
    await flush();
    expect(s.get().list?.open.map((p) => p.key)).toEqual(["b"]);
  });

  it("last emails: asked in one batch for what's not known, dropped once mail changes (9)", async () => {
    const f = fake();
    const s = peopleListStore(f.rpc, () => ({}));
    s.askLastEmails(["a@x.test", "b@x.test", "a@x.test"]);
    s.askLastEmails(["a@x.test"]);
    const asks = f.pending("people.lastEmails");
    expect(asks).toHaveLength(1);
    expect(asks[0]!.params.emails).toEqual(["a@x.test", "b@x.test"]);
    asks[0]!.resolve({ last: { "a@x.test": 7 } });
    await flush();
    expect([...s.get().lastEmails]).toEqual([["a@x.test", 7], ["b@x.test", 0]]);
    f.emit("changed");
    expect(s.get().lastEmails.size).toBe(0);
  });

  it("a person worked on keeps their place when their last item goes (12)", async () => {
    const f = fake();
    const s = peopleListStore(f.rpc, () => ({}));
    s.show(true);
    f.calls[0]!.resolve(list(["a", "b", "c"]));
    await flush();
    s.hold("b");
    s.refresh();
    // b's last item was done: b is out of Open, Everyone still has them
    f.calls[1]!.resolve({ ...list(["a", "c"]), everyone: list(["a", "b", "c"]).everyone });
    await flush();
    const { list: l, held } = s.get();
    const rows = peopleRows(l, "", null, held, "longest").filter((r) => r.kind === "person");
    expect(rows.map((r) => r.kind === "person" && r.key)).toEqual(["a", "b", "c"]);
  });
});

describe("allAccountsFilter (plan 356, Astra's step 5 review 2)", () => {
  it("bounds People to the accounts in the all-accounts Inbox; none in: none; all in: no bound", () => {
    expect(allAccountsFilter([{ id: 1 }, { id: 2, unified: true }])).toEqual({});
    expect(allAccountsFilter([{ id: 1 }, { id: 2, unified: false }])).toEqual({ accounts: [1] });
    expect(allAccountsFilter([{ id: 2, unified: false }])).toEqual({ accounts: [] });
  });
});

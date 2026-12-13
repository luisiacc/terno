import type { PagedState, PagedThreads } from "@terno/client/paged";
import type { LiveBootstrap } from "@terno/client/boot";
import type { Bootstrap } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";
import { accountScope, bootShown, pagedShown, steady, type Held } from "./client-scope";

/** Astra's step 2 review, 12 and 13: what one client gave is never shown, kept or retried for another */
describe("a screen's data is its client's", () => {
  const a = {};
  const b = {};
  const state: PagedState = { items: [{ id: 1 } as never], loading: false, done: true, error: null };
  const held: Held = { list: {} as PagedThreads, client: a, key: "k", scope: "", state, ended: false };

  it("12: a list's rows and handle, kept or live, only for the client that gave them", () => {
    expect(pagedShown(held, a, "k", false)).toMatchObject({ items: state.items, list: held.list, stale: false, of: "k" });
    // plan 428: kept rows say whose question they answer (their marks are theirs)
    expect(pagedShown(held, a, "other", true)).toMatchObject({ items: state.items, list: null, stale: true, of: "k" });
    expect(pagedShown(held, b, "k", false)).toMatchObject({ items: [], list: null, stale: false, of: null });
    expect(pagedShown(held, b, "k", true)).toMatchObject({ items: [], list: null, stale: false });
  });

  it("keeps the last search's rows only within the same accounts: another space's never show (plan 382, Astra's review, 12)", () => {
    const inSpace = accountScope({ search: { query: "lease", accounts: [1, 2] } });
    expect(inSpace).not.toBe(accountScope({ search: { query: "lease" } }));
    expect(accountScope({ search: { query: "a", accounts: [1, 2] } })).toBe(inSpace);
    const kept: Held = { ...held, scope: inSpace };
    expect(pagedShown(kept, a, "other", true, inSpace)).toMatchObject({ items: state.items, stale: true });
    expect(pagedShown(kept, a, "other", true, accountScope({ search: { query: "lease" } }))).toMatchObject({ items: [], stale: false, loading: true });
  });

  it("13: A's snapshot never hides B's failure, and B's Try Again retries B", () => {
    const liveA = { retry: () => "A" } as unknown as LiveBootstrap;
    const liveB = { retry: () => "B" } as unknown as LiveBootstrap;
    const snapA = { client: a, boot: {} as Bootstrap };
    const shown = bootShown(snapA, { client: b, live: liveB }, b, b);
    expect(shown).toMatchObject({ boot: null, failing: true });
    expect(shown.mine).toBe(liveB);
    expect(bootShown(snapA, { client: a, live: liveA }, b, a)).toMatchObject({ boot: snapA.boot, failing: false });
  });
});

describe("the boot's halves keep their objects (plan 425)", () => {
  const client = {};
  const boot = (inboxUnread: number, dark = false) => ({ accounts: [{ id: 1 }], settings: { theme: dark ? "dark" : "light", spaces: [] }, counts: { inboxUnread, perAccount: { 1: inboxUnread } } }) as unknown as Bootstrap;

  it("a counts event changes only the counts; the same snapshot again changes nothing; settings alike by content keep theirs", () => {
    const one = steady(null, client, boot(3));
    const two = steady(one, client, boot(4));
    expect(two.boot).toBe(one.boot);
    expect(two.counts).not.toBe(one.counts);
    expect(two.counts.inboxUnread).toBe(4);
    expect(steady(two, client, boot(4))).toBe(two);
    const three = steady(two, client, boot(4, true));
    expect(three.boot).not.toBe(two.boot);
    expect(three.counts).toBe(two.counts);
  });

  it("another client's snapshot is never kept", () => {
    const one = steady(null, client, boot(3));
    const other = steady(one, {}, boot(3));
    expect(other.boot).not.toBe(one.boot);
  });
});

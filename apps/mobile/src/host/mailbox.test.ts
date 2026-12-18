import type { Transport } from "@terno/core/rpc";
import { describe, expect, it, vi } from "vitest";
import { mailboxes, whichOf, type MailboxClient, type Which } from "./mailbox";

/** A client that remembers what it was given */
class FakeClient implements MailboxClient {
  static made = 0;
  readonly n = ++FakeClient.made;
  transport: Transport | null = null;
  closed = false;
  attach(t: Transport) {
    this.transport = t;
  }
  close() {
    this.closed = true;
  }
}

it("a deferred mail startup failure closes its generation and lets a fresh client retry", async () => {
  let fail!: (error: unknown) => void;
  const failed = new Promise<unknown>((resolve) => { fail = resolve; });
  const stop = vi.fn(async () => {});
  let first = true;
  const m = mailboxes({
    readOpen: () => "mail", writeOpen: async () => {}, removeLegacy: () => {}, makeClient: () => new FakeClient(),
    beforeSwitch: async () => null,
    start: async () => first ? (first = false, { stop, failed }) : { stop },
  });
  m.boot();
  await m.opened();
  const client = m.get().client;
  fail(new Error("startup failed"));
  await vi.waitFor(() => expect(m.get().engine).toBe("failed"));
  expect(stop).toHaveBeenCalledOnce();
  m.retry();
  expect(await m.opened()).not.toBeNull();
  expect(client.closed).toBe(true);
  expect(m.get().client).not.toBe(client);
});

/** Engines the test opens by hand: `finish(i)` brings the i-th up, `fail(i)` fails it */
function harness(last: Which = "mail") {
  const opens: { which: Which; resolve: () => void; reject: (e: Error) => void; stopped: boolean }[] = [];
  const written: Which[] = [];
  const order: string[] = [];
  let reason: string | null = null;
  let stopFails = false, writeFails = false;
  let stopping: (() => void) | null = null;
  const deps = {
    readOpen: () => last,
    writeOpen: async (w: Which) => {
      if (writeFails) throw new Error("disk full");
      written.push(w);
    },
    removeLegacy: vi.fn(),
    makeClient: () => new FakeClient(),
    start: (which: Which) =>
      new Promise<{ stop(): Promise<void> }>((resolve, reject) => {
        const entry = {
          which,
          stopped: false,
          resolve: () =>
            resolve({
              stop: async () => {
                entry.stopped = true;
                order.push(`stop ${which}`);
                if (stopFails) {
                  await new Promise<void>((r) => (stopping = r));
                  throw new Error("cleanup failed");
                }
              },
            }),
          reject,
        };
        opens.push(entry);
        order.push(`start ${which}`);
      }),
    beforeSwitch: vi.fn(async () => reason),
    log: vi.fn(),
  };
  const m = mailboxes(deps);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return {
    m, deps, opens, written, order, settle, refuse: (r: string | null) => (reason = r),
    failStop: () => (stopFails = true), failWrite: () => (writeFails = true), finishStop: () => stopping?.(),
  };
}

describe("whichOf", () => {
  it("is the demo only when mailbox.json says so; anything else is yours", () => {
    expect(whichOf('{"open":"demo"}')).toBe("demo");
    expect(whichOf('{"open":"mail"}')).toBe("mail");
    for (const text of [null, "", "{", '{"open":"other"}', "null", "[]"]) expect(whichOf(text)).toBe("mail");
  });
});

describe("plan 379 §1: the phone's two mailboxes", () => {
  it("boots the last one opened, once, after removing the old folder; remembers it once it's open", async () => {
    const h = harness("demo");
    h.m.boot();
    h.m.boot();
    expect(h.deps.removeLegacy).toHaveBeenCalledTimes(1);
    expect(h.opens.map((o) => o.which)).toEqual(["demo"]);
    expect(h.m.get()).toMatchObject({ which: "demo", engine: "opening" });
    expect(h.written).toEqual([]);
    h.opens[0]!.resolve();
    await h.settle();
    expect(h.m.get().engine).toBe("ready");
    expect(h.written).toEqual(["demo"]);
  });

  it("a later background grant can retry a failed mail open once, never a failed demo", async () => {
    const h = harness();
    h.m.boot({ retryFailedMail: true });
    h.opens[0]!.reject(new Error("unavailable"));
    expect(await h.m.opened()).toBeNull();
    h.m.boot();
    expect(h.opens).toHaveLength(1);
    h.m.boot({ retryFailedMail: true });
    h.m.boot({ retryFailedMail: true });
    expect(h.opens).toHaveLength(2);
    h.opens[1]!.resolve();
    expect((await h.m.opened())?.which).toBe("mail");

    const demo = harness("demo");
    demo.m.boot();
    demo.opens[0]!.reject(new Error("unavailable"));
    await demo.m.opened();
    demo.m.boot({ retryFailedMail: true });
    expect(demo.opens).toHaveLength(1);
  });

  it("switches on a new client after putting away and stopping the open one", async () => {
    const h = harness();
    h.m.boot();
    const first = h.m.get().client as FakeClient;
    h.opens[0]!.resolve();
    await h.settle();
    expect(await h.m.switchTo("demo")).toBe("switched");
    expect(h.deps.beforeSwitch).toHaveBeenCalledTimes(1);
    expect(h.order).toEqual(["start mail", "stop mail", "start demo"]);
    expect(first.closed).toBe(true);
    const second = h.m.get().client as FakeClient;
    expect(second).not.toBe(first);
    expect(second.transport).not.toBeNull();
    expect(h.m.get()).toMatchObject({ which: "demo", engine: "opening" });
    expect(await h.m.switchTo("demo")).toBe("already");
  });

  it("stays where it is when what's open can't be put away", async () => {
    const h = harness();
    h.m.boot();
    h.opens[0]!.resolve();
    await h.settle();
    h.refuse("A message is still sending.");
    expect(await h.m.switchTo("demo")).toEqual({ refused: "A message is still sending." });
    expect(h.order).toEqual(["start mail"]);
    expect(h.m.get()).toMatchObject({ which: "mail", engine: "ready" });
  });

  it("runs one switch at a time (Neon 6)", async () => {
    const h = harness();
    h.m.boot();
    h.opens[0]!.resolve();
    await h.settle();
    const first = h.m.switchTo("demo");
    expect(await h.m.switchTo("demo")).toBe("busy");
    expect(await first).toBe("switched");
  });

  it("waits for a mailbox still opening before stopping it, so the same file is never open twice (Neon 6)", async () => {
    const h = harness();
    h.m.boot();
    const switching = h.m.switchTo("demo");
    await h.settle();
    expect(h.order).toEqual(["start mail"]);
    h.opens[0]!.resolve();
    expect(await switching).toBe("switched");
    expect(h.order).toEqual(["start mail", "stop mail", "start demo"]);
    // it came up while a switch waited: never put away (nothing was shown of it), remembered as it opened
    expect(h.deps.beforeSwitch).not.toHaveBeenCalled();
  });

  it("a failed open says so; Try Again opens the same mailbox on a new client; a switch away needs no put-away", async () => {
    const h = harness();
    h.m.boot();
    const first = h.m.get().client as FakeClient;
    h.opens[0]!.reject(new Error("no space"));
    await h.settle();
    expect(h.m.get().engine).toBe("failed");
    expect(h.deps.log).toHaveBeenCalledWith("[engine] didn't open", expect.objectContaining({ message: "no space" }));
    h.m.retry();
    expect(first.closed).toBe(true);
    expect(h.m.get()).toMatchObject({ which: "mail", engine: "opening" });
    expect(h.m.get().client).not.toBe(first);
    h.opens[1]!.reject(new Error("still no space"));
    await h.settle();
    expect(await h.m.switchTo("demo")).toBe("switched");
    expect(h.deps.beforeSwitch).not.toHaveBeenCalled();
    expect(h.written).toEqual([]);
  });

  it("Try Again does nothing while it's opening or open", async () => {
    const h = harness();
    h.m.boot();
    h.m.retry();
    h.opens[0]!.resolve();
    await h.settle();
    h.m.retry();
    expect(h.opens).toHaveLength(1);
  });

  it("leaves the open mailbox's screens before its engine stops, and a stop that fails still opens the other (Astra's review)", async () => {
    const h = harness();
    h.m.boot();
    h.opens[0]!.resolve();
    await h.settle();
    const before = h.m.get().client;
    h.failStop();
    const switching = h.m.switchTo("demo");
    await h.settle();
    expect(h.m.get()).toMatchObject({ which: "mail", engine: "opening" });
    h.finishStop();
    expect(await switching).toBe("switched");
    expect(h.deps.log).toHaveBeenCalledWith("[engine] didn't stop", expect.any(Error));
    expect(before.closed).toBe(true);
    expect(h.m.get()).toMatchObject({ which: "demo", engine: "opening" });
    h.opens[1]!.resolve();
    await h.settle();
    expect(h.m.get().engine).toBe("ready");
  });

  it("is remembered before it's shown; a write that fails is logged and the mailbox still opens (Astra's review)", async () => {
    const h = harness();
    h.failWrite();
    h.m.boot();
    h.opens[0]!.resolve();
    await h.settle();
    expect(h.m.get().engine).toBe("ready");
    expect(h.deps.log).toHaveBeenCalledWith("[mailbox] not remembered", expect.any(Error));
  });

  it("plan 381: opened() is the open mailbox's engine once it settles, the latest open's after a switch, null when it failed", async () => {
    const h = harness();
    expect(await h.m.opened()).toBeNull();
    h.m.boot();
    const first = h.m.opened();
    h.opens[0]!.resolve();
    expect(await first).toMatchObject({ which: "mail", engine: { stop: expect.any(Function) } });
    const switching = h.m.switchTo("demo");
    const during = h.m.opened();
    await h.settle();
    h.opens[1]!.reject(new Error("no space"));
    await switching;
    expect(await during).toBeNull();
    h.m.retry();
    const again = h.m.opened();
    h.opens[2]!.resolve();
    expect((await again)?.which).toBe("demo");
  });
});

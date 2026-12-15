import type { RpcLike } from "@terno/client/rpc";
import type { Account } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { composer, type Closed } from "./composer";

beforeAll(() => setLocale("en", en));
const accounts = [{ id: 1, email: "me@acme.studio" }] as Account[];
const store = () => {
  const calls: string[] = [];
  const rpc = { call: vi.fn(async (m: string) => (calls.push(m), m === "drafts.save" ? { id: 9, generation: "g", revision: 1 } : {})) } as unknown as RpcLike;
  return { rpc, calls };
};

describe("the phone's composer (plan 397 §4)", () => {
  it("keeps a written draft when it's pulled down; one with nothing in it just goes", async () => {
    const said: Closed[] = [];
    composer.sayWith((c) => said.push(c));
    const { rpc, calls } = store();
    expect(await composer.open(rpc, { kind: "new" }, accounts)).toBe(true);
    const open = composer.current()!;
    open.session.edit({ bodyText: "Hola" });
    await composer.close(open);
    expect(composer.current()).toBeNull();
    expect(calls).toEqual(["drafts.save"]);
    await composer.open(rpc, { kind: "new" }, accounts);
    await composer.close(composer.current()!);
    expect(said).toEqual(["kept", "discarded"]);
  });

  it("opening another keeps the first one's draft; nothing opens without an account", async () => {
    const said: Closed[] = [];
    composer.sayWith((c) => said.push(c));
    const { rpc, calls } = store();
    await composer.open(rpc, { kind: "new" }, accounts);
    composer.current()!.session.edit({ bodyText: "first" });
    await composer.open(rpc, { kind: "new", to: "ana@example.com" }, accounts);
    expect(said).toEqual(["kept"]);
    expect(calls).toEqual(["drafts.save"]);
    expect(composer.current()!.session.fields.toText).toBe("ana@example.com");
    expect(await composer.open(rpc, { kind: "new" }, [])).toBe(false);
    await composer.discard(composer.current()!);
    expect(said).toEqual(["kept", "deleted"]);
  });
});

describe("Astra's review of step 4", () => {
  // 2: a draft that couldn't be stored as it was put away comes back, with why, its edits still taken
  it("brings back a draft it couldn't store, and one it couldn't delete", async () => {
    let fail = true;
    const rpc = { call: vi.fn(async () => (fail ? Promise.reject(new Error("offline")) : { id: 9, generation: "g", revision: 1 })) } as unknown as RpcLike;
    await composer.open(rpc, { kind: "new" }, accounts);
    const first = composer.current()!;
    first.session.edit({ bodyText: "only copy" });
    await composer.close(first);
    const back = composer.current()!;
    expect(back.session).toBe(first.session);
    expect(back.problem).toMatch(/Couldn’t save/);
    // and nothing replaces it while it can't be stored
    expect(await composer.open(rpc, { kind: "new" }, accounts)).toBe(false);
    expect(composer.current()!.session).toBe(first.session);
    fail = false;
    await composer.close(composer.current()!);
    expect(composer.current()).toBeNull();
  });

  // 1: one being sent is never put away or replaced
  it("leaves a draft being sent where it is", async () => {
    const { rpc } = store();
    await composer.open(rpc, { kind: "new" }, accounts);
    const open = composer.current()!;
    open.session.freeze();
    await composer.close(open);
    expect(await composer.open(rpc, { kind: "new" }, accounts)).toBe(false);
    expect(composer.current()).toBe(open);
    open.session.thaw();
    await composer.discard(open);
  });

  // 5, 12: the lists of drafts read again as a composer closes; an Undo knows whether the user moved on
  it("says when drafts changed, and which composer is open", async () => {
    const { rpc } = store();
    const before = composer.touched();
    const gen = composer.generation();
    await composer.open(rpc, { kind: "new" }, accounts);
    expect(composer.generation()).not.toBe(gen);
    await composer.close(composer.current()!);
    expect(composer.touched()).toBeGreaterThan(before);
    expect(composer.generation()).not.toBe(gen);
  });
});

describe("plan 379 §1: putting the composer away before another mailbox opens (Neon 5)", () => {
  it("saves the open draft and closes it; with nothing open there's nothing to do", async () => {
    expect(await composer.putAway()).toBe(true);
    const { rpc, calls } = store();
    await composer.open(rpc, { kind: "new" }, accounts);
    composer.current()!.session.edit({ bodyText: "keep me" });
    expect(await composer.putAway()).toBe(true);
    expect(calls).toEqual(["drafts.save"]);
    expect(composer.current()).toBeNull();
  });

  it("stays when the draft can't be saved (back with why) or is being sent", async () => {
    const rpc = { call: vi.fn(async () => Promise.reject(new Error("offline"))) } as unknown as RpcLike;
    await composer.open(rpc, { kind: "new" }, accounts);
    const open = composer.current()!;
    open.session.edit({ bodyText: "only copy" });
    expect(await composer.putAway()).toBe(false);
    expect(composer.current()!.session).toBe(open.session);
    expect(composer.current()!.problem).toMatch(/Couldn’t save/);
    const back = composer.current()!;
    back.session.freeze();
    expect(await composer.putAway()).toBe(false);
    expect(composer.current()).toBe(back);
    back.session.thaw();
    (rpc.call as ReturnType<typeof vi.fn>).mockImplementation(async () => ({}));
    await composer.discard(back);
  });

  it("waits for a close still storing: one that couldn't be stored comes back and holds the switch (Astra's review)", async () => {
    let fail!: () => void;
    const gate = new Promise<void>((r) => (fail = r));
    const rpc = { call: vi.fn(async () => { await gate; throw new Error("offline"); }) } as unknown as RpcLike;
    await composer.open(rpc, { kind: "new" }, accounts);
    const open = composer.current()!;
    open.session.edit({ bodyText: "only copy" });
    const closing = composer.close(open);
    expect(composer.current()).toBeNull();
    const away = composer.putAway();
    await Promise.resolve();
    fail();
    await closing;
    // it came back, and the switch tried it again rather than leaving it behind
    expect(await away).toBe(false);
    expect(composer.current()!.session).toBe(open.session);
    (rpc.call as ReturnType<typeof vi.fn>).mockImplementation(async () => ({}));
    await composer.discard(composer.current()!);
  });

  it("stays while files are being added to the draft (plan 379 §8)", async () => {
    const { rpc } = store();
    await composer.open(rpc, { kind: "new" }, accounts);
    const open = composer.current()!;
    composer.setAttaching(open, true);
    expect(composer.attaching()).toBe(true);
    expect(await composer.putAway()).toBe(false);
    expect(composer.current()).toBe(open);
    composer.setAttaching(open, false);
    expect(await composer.putAway()).toBe(true);
    expect(composer.attaching()).toBe(false);
  });

  it("waits for every close still storing, not only the last (Astra's review of step 4)", async () => {
    let fail!: () => void;
    const gate = new Promise<void>((r) => (fail = r));
    const rpc = { call: vi.fn(async () => { await gate; throw new Error("offline"); }) } as unknown as RpcLike;
    await composer.open(rpc, { kind: "new" }, accounts);
    const a = composer.current()!;
    a.session.edit({ bodyText: "only copy" });
    const closingA = composer.close(a);
    // B opens only once A's close has come out
    const opening = composer.open(store().rpc, { kind: "new" }, accounts);
    const away = composer.putAway();
    fail();
    await closingA;
    expect(await opening).toBe(false);
    expect(await away).toBe(false);
    expect(composer.current()!.session).toBe(a.session);
    (rpc.call as ReturnType<typeof vi.fn>).mockImplementation(async () => ({}));
    await composer.discard(composer.current()!);
  });

  it("files being added hold it against every close, delete and replacement", async () => {
    const { rpc } = store();
    await composer.open(rpc, { kind: "new" }, accounts);
    const open = composer.current()!;
    open.session.edit({ bodyText: "x" });
    composer.setAttaching(open, true);
    await composer.close(open);
    await composer.discard(open);
    expect(await composer.open(rpc, { kind: "new" }, accounts)).toBe(false);
    expect(composer.current()).toBe(open);
    composer.setAttaching(open, false);
    await composer.discard(open);
  });
});


describe("plan 380 §5: Write with AI in the open composer", () => {
  const engine = () => {
    const calls: string[] = [];
    const rpc = {
      call: vi.fn(async (m: string) => (calls.push(m), m === "drafts.save" ? { id: 9, generation: "g", revision: 1 } : m === "ai.compose" ? new Promise(() => {}) : {})),
      on: () => () => {},
    } as unknown as RpcLike;
    return { rpc, calls };
  };

  it("while it writes, nothing closes, deletes, replaces or puts it away; the host hears it start and stop", async () => {
    const { rpc } = engine();
    await composer.open(rpc, { kind: "new" }, accounts);
    const open = composer.current()!;
    open.session.edit({ bodyText: "notes" });
    let heard = 0;
    const off = composer.subscribe(() => heard++);
    expect(open.write.write({ op: { kind: "asIs", instruction: "x" } }, { offered: true, signature: null })).toBe(true);
    expect(composer.writing()).toBe(true);
    expect(heard).toBeGreaterThan(0);
    await composer.close(open);
    await composer.discard(open);
    expect(await composer.open(rpc, { kind: "new" }, accounts)).toBe(false);
    expect(await composer.putAway()).toBe(false);
    expect(composer.current()).toBe(open);
    open.write.stop();
    expect(composer.writing()).toBe(false);
    off();
    await composer.discard(open);
  });

  it("lets the AI's session go however it closes: kept, deleted, put away or sent", async () => {
    for (const how of ["close", "discard", "putAway", "sent"] as const) {
      const { rpc, calls } = engine();
      await composer.open(rpc, { kind: "new" }, accounts);
      const open = composer.current()!;
      open.session.edit({ bodyText: "words" });
      open.write.write({ op: { kind: "asIs", instruction: "x" } }, { offered: true, signature: null });
      open.write.stop();
      if (how === "close") await composer.close(open);
      else if (how === "discard") await composer.discard(open);
      else if (how === "putAway") await composer.putAway();
      else composer.sent(open);
      expect(composer.current()).toBeNull();
      expect(calls.filter((m) => m === "ai.composeEnd")).toHaveLength(1);
    }
  });

  it("a draft that couldn't be stored comes back with its Write still going", async () => {
    let fail = true;
    const rpc = { call: vi.fn(async (m: string) => (fail && m === "drafts.save" ? Promise.reject(new Error("offline")) : {})), on: () => () => {} } as unknown as RpcLike;
    await composer.open(rpc, { kind: "new" }, accounts);
    const open = composer.current()!;
    open.session.edit({ bodyText: "only copy" });
    open.write.place("written");
    await composer.close(open);
    const back = composer.current()!;
    expect(back.write).toBe(open.write);
    expect(back.write.state.canUndo).toBe(true);
    fail = false;
    await composer.discard(back);
  });
});

describe("plan 449 (Codex review 4): an Undo's draft never takes a composer's place", () => {
  it("`idle` opens only with no composer open once closing has settled, and the one open stays as it was", async () => {
    const { rpc, calls } = store();
    await composer.open(rpc, { kind: "new" }, accounts);
    const writing = composer.current()!;
    writing.session.edit({ bodyText: "B, being written" });
    expect(await composer.open(rpc, { kind: "new", to: "ana@example.com" }, accounts, null, { idle: true })).toBe(false);
    expect(composer.current()).toBe(writing);
    expect(calls).toEqual([]);
    // closed, it's let through (once the close has settled)
    const closing = composer.close(writing);
    expect(await composer.open(rpc, { kind: "new", to: "ana@example.com" }, accounts, null, { idle: true })).toBe(true);
    await closing;
    expect(composer.current()!.session.fields.toText).toBe("ana@example.com");
    await composer.discard(composer.current()!);
  });
});

describe("plan 462: dictation's words go in however the composer closes (Codex's code review, 3, 9)", () => {
  it("runs what the composer finishes before its draft is stored: a pull down, another composer, another mailbox", async () => {
    const { rpc } = store();
    const saved: string[] = [];
    const watch = (o: NonNullable<ReturnType<typeof composer.current>>) =>
      composer.beforeClose(o, () => {
        o.session.edit({ bodyText: `${o.session.fields.bodyText} heard` });
        saved.push(o.session.fields.bodyText);
      });
    await composer.open(rpc, { kind: "new" }, accounts);
    const first = composer.current()!;
    first.session.edit({ bodyText: "pulled" });
    watch(first);
    const closing = composer.close(first);
    // still storing: the reader's answers wait
    expect(composer.closing()).toBe(true);
    await closing;
    expect(composer.closing()).toBe(false);
    expect(saved).toEqual(["pulled heard"]);

    await composer.open(rpc, { kind: "new" }, accounts);
    const second = composer.current()!;
    second.session.edit({ bodyText: "replaced" });
    const off = watch(second);
    await composer.open(rpc, { kind: "new" }, accounts);
    expect(saved).toEqual(["pulled heard", "replaced heard"]);
    off();

    const third = composer.current()!;
    third.session.edit({ bodyText: "away" });
    watch(third);
    expect(await composer.putAway()).toBe(true);
    expect(saved).toEqual(["pulled heard", "replaced heard", "away heard"]);
  });
});

describe("plan 462 (Codex's round 2, 5): a composer gone is still storing as it goes", () => {
  it("whoever hears the composer go hears it closing, on Close, Delete and a mailbox switch", async () => {
    const { rpc } = store();
    const heard: boolean[] = [];
    const off = composer.subscribe(() => {
      if (composer.current() === null) heard.push(composer.closing());
    });
    for (const how of ["close", "discard", "putAway"] as const) {
      await composer.open(rpc, { kind: "new" }, accounts);
      const open = composer.current()!;
      open.session.edit({ bodyText: how });
      heard.length = 0;
      await (how === "close" ? composer.close(open) : how === "discard" ? composer.discard(open) : composer.putAway());
      // the first it hears of it is closing; the last, done
      expect(heard[0]).toBe(true);
      expect(heard.at(-1)).toBe(false);
    }
    off();
  });
});


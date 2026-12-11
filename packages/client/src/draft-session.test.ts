import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_AUTO, type DraftFields } from "./draft-fields";
import { DraftSession, MAX_WAIT_MS, QUIET_MS } from "./draft-session";
import type { RpcLike } from "./rpc";

const fields = (over: Partial<DraftFields> = {}): DraftFields => ({
  accountId: 1, threadId: null, mode: "new", toText: "", ccText: "", bccText: "", auto: NO_AUTO, subject: "", subjectEdited: false,
  bodyText: "", bodyHtml: "", quotedText: "", includeQuote: false, inReplyToMessageId: null, forwardOfMessageId: null, uiState: "open", ...over,
});

type Call = { method: string; params: Record<string, unknown>; settle: (v: unknown) => void; fail: (e: unknown) => void };

/** a store that answers when told: every call waits for its settle */
function fakeStore() {
  const calls: Call[] = [];
  const rpc = {
    call: (method: string, params: Record<string, unknown>) =>
      new Promise((resolve, reject) => calls.push({ method, params, settle: resolve, fail: reject })),
  } as unknown as RpcLike;
  /** answers the latest save as the store does: a new draft, or the next revision of the one named */
  const saved = (c: Call, id = 7) => ({ id: (c.params.id as number | undefined) ?? id, generation: (c.params.generation as string | undefined) ?? "g1", revision: ((c.params.baseRevision as number | undefined) ?? 0) + 1 });
  return { rpc, calls, saved, saves: () => calls.filter((c) => c.method === "drafts.save") };
}

const tick = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("a composer's draft (plan 377 §4, Neon's review 5)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("isn't saved until something is written, then after a quiet moment, and at most five seconds into typing", async () => {
    const store = fakeStore();
    const s = new DraftSession(store.rpc, fields({ toText: "ana@example.com", auto: { to: ["ana@example.com"], cc: [], bcc: [] } }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(store.saves()).toHaveLength(0);
    // typing every 300 ms never lets it rest: the five-second cap saves anyway
    for (let t = 0; t < MAX_WAIT_MS; t += 300) {
      s.edit({ bodyText: `x${t}` });
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(store.saves()).toHaveLength(1);
    store.saves()[0]!.settle(store.saved(store.saves()[0]!));
    await tick();
    s.edit({ bodyText: "done" });
    await vi.advanceTimersByTimeAsync(QUIET_MS - 1);
    expect(store.saves()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(store.saves()).toHaveLength(2);
    // it continues the draft the store gave
    expect(store.saves()[1]!.params).toMatchObject({ id: 7, generation: "g1", baseRevision: 1, bodyText: "done" });
  });

  it("saves one at a time; edits made during a save go in the next, and flush waits for them all", async () => {
    const store = fakeStore();
    const s = new DraftSession(store.rpc, fields());
    s.edit({ bodyText: "a" });
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    s.edit({ bodyText: "ab" });
    const flushed = s.flush();
    await tick();
    expect(store.saves()).toHaveLength(1);
    store.saves()[0]!.settle(store.saved(store.saves()[0]!));
    await tick();
    expect(store.saves()).toHaveLength(2);
    expect(store.saves()[1]!.params).toMatchObject({ bodyText: "ab", baseRevision: 1 });
    let done: boolean | null = null;
    void flushed.then((v) => (done = v));
    await tick();
    expect(done).toBe(null);
    store.saves()[1]!.settle(store.saved(store.saves()[1]!));
    await tick();
    expect(done).toBe(true);
    expect(s.stored).toEqual({ id: 7, generation: "g1", revision: 2 });
  });

  it("adopts the draft the store answers with: a stale base comes back as a new draft, and it continues that one", async () => {
    const store = fakeStore();
    const s = new DraftSession(store.rpc, fields(), { id: 7, generation: "g1", revision: 3 });
    s.edit({ bodyText: "mine" });
    const f = s.flush();
    await tick();
    store.saves()[0]!.settle({ id: 9, generation: "g2", revision: 1 });
    expect(await f).toBe(true);
    s.edit({ bodyText: "mine too" });
    void s.flush();
    await tick();
    expect(store.saves()[1]!.params).toMatchObject({ id: 9, generation: "g2", baseRevision: 1 });
  });

  it("a gone draft keeps its text and saves nothing over it until kept as a new draft", async () => {
    const store = fakeStore();
    const s = new DraftSession(store.rpc, fields(), { id: 7, generation: "g1", revision: 1 });
    s.edit({ bodyText: "words" });
    const f = s.flush();
    await tick();
    store.saves()[0]!.settle(null);
    expect(await f).toBe(false);
    expect(s.status).toBe("gone");
    s.edit({ bodyText: "more words" });
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS * 2);
    expect(store.saves()).toHaveLength(1);
    expect(s.fields.bodyText).toBe("more words");
    const again = s.saveAsNew();
    await tick();
    expect(store.saves()[1]!.params.id).toBeUndefined();
    expect(store.saves()[1]!.params).toMatchObject({ bodyText: "more words" });
    store.saves()[1]!.settle({ id: 12, generation: "g3", revision: 1 });
    expect(await again).toBe(true);
    expect(s.stored?.id).toBe(12);
  });

  it("a refused save (too long) isn't retried until the next edit; another failure is, with a backoff", async () => {
    const store = fakeStore();
    const s = new DraftSession(store.rpc, fields());
    s.edit({ bodyText: "huge" });
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    store.saves()[0]!.fail({ code: "BAD_REQUEST" });
    await tick();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(store.saves()).toHaveLength(1);
    expect(s.status).toBe("refused");
    expect(await s.flush()).toBe(false);
    s.edit({ bodyText: "small" });
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(store.saves()).toHaveLength(2);
    store.saves()[1]!.fail({ code: "INTERNAL" });
    await tick();
    expect(s.status).toBe("error");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(store.saves()).toHaveLength(3);
    store.saves()[2]!.settle(store.saved(store.saves()[2]!));
    await tick();
    expect(s.status).toBe("saved");
  });

  it("closing with nothing written deletes what was stored; with something written, stores it first", async () => {
    const store = fakeStore();
    const empty = new DraftSession(store.rpc, fields({ toText: "bo@example.com", auto: { to: ["bo@example.com"], cc: [], bcc: [] } }), { id: 3, generation: "g", revision: 2 });
    const closing = empty.close();
    await tick();
    expect(store.calls.at(-1)).toMatchObject({ method: "drafts.delete", params: { id: 3, generation: "g" } });
    store.calls.at(-1)!.settle({ ok: true });
    expect(await closing).toBe("discarded");

    const written = new DraftSession(store.rpc, fields());
    written.edit({ bodyText: "keep me" });
    const kept = written.close();
    await tick();
    const save = store.saves().at(-1)!;
    expect(save.params).toMatchObject({ bodyText: "keep me" });
    save.settle(store.saved(save));
    expect(await kept).toBe("kept");
    // closed: an edit after it saves nothing
    written.edit({ bodyText: "late" });
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS);
    expect(store.saves().at(-1)).toBe(save);
  });

  it("a prefilled reply nobody touched is never stored, and closing it deletes nothing", async () => {
    const store = fakeStore();
    const s = new DraftSession(store.rpc, fields({ mode: "reply", toText: "ana@example.com", auto: { to: ["ana@example.com"], cc: [], bcc: [] }, quotedText: "> hi", includeQuote: true }));
    expect(await s.flush()).toBe(true);
    expect(await s.close()).toBe("discarded");
    expect(store.calls).toHaveLength(0);
  });
});

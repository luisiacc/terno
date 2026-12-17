// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const frames: (() => void)[] = [];
vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
vi.stubGlobal("cancelAnimationFrame", () => void frames.splice(0));

const listeners = new Map<string, (e: unknown) => void>();
const call = vi.fn(async (method: string): Promise<unknown> => (method === "ai.prepareReply" ? { status: "started" } : { ok: true }));
vi.mock("~/rpc/connection", () => ({ client: { call, on: (name: string, l: (e: unknown) => void) => (listeners.set(name, l), () => {}), connectionVersion: 1 } }));
const detail = { thread: { id: 7, accountId: 1, waitingSince: Date.now() - 1000, inSpam: false, inTrash: false }, messages: [{ id: 1, from: { name: "Ana", email: "a@x.test" }, to: [], cc: [], isSent: false }] };
const useThreads = create<{ details: Map<number, typeof detail> }>(() => ({ details: new Map([[7, detail]]) }));
vi.mock("~/state/threads", () => ({ loadThread: async () => detail, useThreads, invalidateThreads: vi.fn() }));
vi.mock("~/lib/page", async (real) => ({ ...(await real<object>()), readerShown: () => true }));
const composeLanding = vi.fn(async () => ({ kind: "none" }));
vi.mock("~/lib/compose", async (real) => ({ ...(await real<object>()), composeLanding }));
const discardIfEmpty = vi.fn(async () => undefined);
vi.mock("~/lib/drafts", async (real) => ({ ...(await real<object>()), discardIfEmpty }));
const commitPrepared = vi.fn(() => true);
const answerPrepared = vi.fn();
vi.mock("~/lib/ai-draft", async (real) => ({ ...(await real<object>()), commitPrepared, answerPrepared }));

const { useDrafts } = await import("~/lib/drafts");
const { answerReply, chooseReplyAll, installReplies, replyChoice, replyReady, useReplies, useReply } = await import("./replies");
installReplies();
const { noteExplicitOpen } = await import("./open-dwell");
const { setApp } = await import("~/state/app");

const opened = async () => {
  setApp({ selectedId: 7, settings: { replies: { enabled: true } } as never, accounts: [{ email: "me@x.test" }] as never });
  noteExplicitOpen(7);
  await vi.waitFor(() => expect(call).toHaveBeenCalledWith("ai.prepareReply", expect.anything()), { timeout: 2000 });
};

describe("what a window shows of a prepared reply (plan 144)", () => {
  beforeEach(() => {
    call.mockClear();
    frames.length = 0;
    useReplies.setState({ shown: null });
  });

  it("Plan 147: what Undo brought back isn't there for r and a with Dev mode's switch off", () => {
    useReplies.setState({ shown: { threadId: 7, phase: "ready", text: "Hola", row: { body: "Hola" } as never } });
    setApp({ devAi: null, settings: { replies: { enabled: true } } as never });
    expect(replyReady(7)).toBe(true);
    setApp({ devAi: { anthropic: true, openai: false, jev: false }, settings: { replies: { enabled: true }, devAi: false } as never });
    expect(replyReady(7)).toBe(false);
    setApp({ devAi: null });
  });

  it("a different default From takes down the prepared card, including its late events", async () => {
    await opened();
    const event = listeners.get("aiReply")!;
    const ready = { threadId: 7, phase: "ready", row: { rowId: "r", state: "ready", body: "Hi" } };
    event(ready);
    expect(useReplies.getState().shown?.text).toBe("Hi");
    setApp({ accounts: [{ id: 1, email: "me@x.test", sendAs: [{ name: "Team", email: "team@x.test", isDefault: true }] }] as never });
    event(ready);
    expect(useReplies.getState().shown).toBeNull();
  });

  it("new mail during the stream ends it: the next word doesn't bring back what's out of date", async () => {
    await opened();
    const event = listeners.get("aiReply")!;
    event({ threadId: 7, phase: "writing", text: "Hola" });
    frames.splice(0).forEach((f) => f());
    expect(useReplies.getState().shown?.text).toBe("Hola");
    useThreads.setState({ details: new Map([[7, { ...detail, messages: [...detail.messages, { ...detail.messages[0]!, id: 2 }] }]]) });
    expect(useReplies.getState().shown).toBeNull();
    expect(call).toHaveBeenCalledWith("ai.replyLeave", { threadId: 7 });
    event({ threadId: 7, phase: "writing", text: "Hola Ana" });
    frames.splice(0).forEach((f) => f());
    expect(useReplies.getState().shown).toBeNull();
  });
});

describe("plan 215: a conversation marked Done (no reply needed)", () => {
  it("what's shown goes, and the stream's next word doesn't bring it back", async () => {
    call.mockClear();
    frames.length = 0;
    useThreads.setState({ details: new Map([[7, detail]]) });
    await opened();
    const event = listeners.get("aiReply")!;
    event({ threadId: 7, phase: "ready", row: { body: "Hola Ana" } });
    expect(useReplies.getState().shown?.text).toBe("Hola Ana");
    useThreads.setState({ details: new Map([[7, { ...detail, thread: { ...detail.thread, waitingSince: null as unknown as number } }]]) });
    expect(useReplies.getState().shown).toBeNull();
    expect(call).toHaveBeenCalledWith("ai.replyLeave", { threadId: 7 });
    event({ threadId: 7, phase: "writing", text: "Hola" });
    frames.splice(0).forEach((f) => f());
    expect(useReplies.getState().shown).toBeNull();
    useThreads.setState({ details: new Map([[7, detail]]) });
  });

  it("Codex code review 2: a cached reply that comes back after the conversation stopped waiting here isn't shown", async () => {
    call.mockClear();
    useReplies.setState({ shown: null });
    useThreads.setState({ details: new Map([[7, { ...detail, thread: { ...detail.thread, waitingSince: null as unknown as number } }]]) });
    call.mockImplementationOnce(async () => ({ status: "ready", row: { body: "Hola Ana" } }));
    await opened();
    await new Promise((r) => setTimeout(r, 0));
    expect(useReplies.getState().shown).toBeNull();
    useThreads.setState({ details: new Map([[7, detail]]) });
  });
});

describe("plan 144, owner's decisions (2): the card's Reply | Reply all", () => {
  beforeEach(() => {
    call.mockClear();
    composeLanding.mockClear();
    useReplies.setState({ shown: null, all: null });
  });

  it("Reply unless Reply all is chosen; Use (and R, which is Use) answers with the choice, `a` always with everyone", async () => {
    expect(replyChoice(7)).toBe("reply");
    useReplies.setState({ shown: { threadId: 7, phase: "ready", text: "Hola", row: { rowId: "r", revision: 0, to: [], body: "Hola" } as never } });
    await useReply(7);
    expect(composeLanding).toHaveBeenLastCalledWith("reply", 7);
    chooseReplyAll(7, true);
    expect(replyChoice(7)).toBe("replyAll");
    // another conversation's choice isn't this one's
    expect(replyChoice(8)).toBe("reply");
    useReplies.setState({ shown: { threadId: 7, phase: "ready", text: "Hola", row: { rowId: "r", revision: 0, to: [], body: "Hola" } as never } });
    await useReply(7);
    expect(composeLanding).toHaveBeenLastCalledWith("replyAll", 7);
    useReplies.setState({ shown: { threadId: 7, phase: "ready", text: "Hola", row: { rowId: "r", revision: 0, to: [], body: "Hola" } as never } });
    await useReply(7, "reply");
    expect(composeLanding).toHaveBeenLastCalledWith("reply", 7);
  });

  it("leaving the conversation forgets it: the next one starts on Reply", async () => {
    await opened();
    chooseReplyAll(7, true);
    setApp({ selectedId: 8 });
    expect(useReplies.getState().all).toBeNull();
  });
});

describe("plan 339 (the owner): a pill lands as Use does and writes that answer there", () => {
  const yes = { kind: "yes" as const, label: "Yes, the 19th works" };
  const choosing = () => useReplies.setState({ shown: { threadId: 7, phase: "ready", text: "", row: { rowId: "r", revision: 0, to: [], body: null, answers: [yes] } as never } });
  beforeEach(() => {
    call.mockClear();
    composeLanding.mockClear();
    commitPrepared.mockClear();
    answerPrepared.mockClear();
    useReplies.setState({ shown: null, all: null });
  });

  const drafted = (key: string, mode: string) => useDrafts.setState({ drafts: { ...useDrafts.getState().drafts, [key]: { key, mode, threadId: 7 } as never } });

  it("lands in the card's mode, marks the row used, and asks for the reply with that answer; nothing is put in first", async () => {
    composeLanding.mockImplementationOnce(async () => ({ kind: "created", key: "d1" }) as never);
    drafted("d1", "replyAll");
    const used = { rowId: "r", revision: 1, state: "used", body: null, to: [], answers: [yes] };
    call.mockImplementationOnce(async () => used);
    choosing();
    chooseReplyAll(7, true);
    await answerReply(7, yes);
    expect(composeLanding).toHaveBeenCalledWith("replyAll", 7);
    expect(call).toHaveBeenCalledWith("ai.replyAct", expect.objectContaining({ action: "use", rowId: "r", revision: 0 }));
    expect(commitPrepared).not.toHaveBeenCalled();
    expect(answerPrepared).toHaveBeenCalledWith("d1", used, yes, true);
    expect(useReplies.getState().shown).toBeNull();
  });

  it("gives the prepared row back if From changes within its mailbox during Use", async () => {
    const key = "alias-reply";
    composeLanding.mockResolvedValueOnce({ kind: "created", key } as never);
    drafted(key, "reply");
    call.mockImplementationOnce(async () => {
      useDrafts.setState(({ drafts }) => ({ drafts: { ...drafts, [key]: { ...drafts[key]!, sendAs: "desk@example.test" } } }));
      return { rowId: "r", revision: 1, state: "used", answers: [yes] };
    });
    choosing();
    await answerReply(7, yes);
    expect(answerPrepared).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledWith("ai.replyAct", expect.objectContaining({ action: "restore", rowId: "r" }));
  });

  it("Codex review of the owner's decision 3: the composer gone (or a forward now) while the row was claimed: nothing lands, and the card is offered again", async () => {
    composeLanding.mockImplementationOnce(async () => ({ kind: "created", key: "d9" }) as never);
    call.mockImplementationOnce(async () => ({ rowId: "r", revision: 1, state: "used", body: null, to: [], answers: [yes] }));
    choosing();
    await answerReply(7, yes);
    expect(answerPrepared).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledWith("ai.replyAct", expect.objectContaining({ action: "restore", rowId: "r", revision: 1 }));
    composeLanding.mockImplementationOnce(async () => ({ kind: "created", key: "d8" }) as never);
    call.mockImplementationOnce(async () => ({ rowId: "r", revision: 1, state: "used", body: null, to: [], answers: [yes] }));
    drafted("d8", "forward");
    choosing();
    call.mockClear();
    await answerReply(7, yes);
    expect(answerPrepared).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledWith("ai.replyAct", expect.objectContaining({ action: "restore", rowId: "r", revision: 1 }));
  });

  it("Fable's review: a second press while the first lands (Yes, then No) is the same one: one claim, one reply", async () => {
    composeLanding.mockImplementation(async () => ({ kind: "created", key: "d5" }) as never);
    drafted("d5", "reply");
    call.mockImplementation(async (method: string) => (method === "ai.replyAct" ? { rowId: "r", revision: 0, state: "ready", body: null, to: [], answers: [yes] } : { ok: true }));
    choosing();
    await Promise.all([answerReply(7, yes), answerReply(7, { kind: "no", label: "No" })]);
    expect(call.mock.calls.filter(([m]) => m === "ai.replyAct")).toHaveLength(1);
    expect(answerPrepared).toHaveBeenCalledTimes(1);
    composeLanding.mockReset();
    composeLanding.mockImplementation(async () => ({ kind: "none" }) as never);
    call.mockImplementation(async (method: string): Promise<unknown> => (method === "ai.prepareReply" ? { status: "started" } : { ok: true }));
  });

  it("Astra's review: the claim answered late, with another conversation's card showing by then, leaves that card alone", async () => {
    composeLanding.mockImplementationOnce(async () => ({ kind: "created", key: "d6" }) as never);
    drafted("d6", "reply");
    let answer!: (v: unknown) => void;
    call.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    choosing();
    const pressed = answerReply(7, yes);
    await vi.waitFor(() => expect(answer).toBeDefined());
    const other = { threadId: 8, phase: "ready" as const, text: "", row: { rowId: "r8", revision: 0, to: [], body: null, answers: [yes] } as never };
    useReplies.setState({ shown: other });
    answer({ rowId: "r", revision: 0, state: "ready", body: null, to: [], answers: [yes] });
    await pressed;
    expect(useReplies.getState().shown).toEqual(other);
  });

  it("Fable's review: a stale card says so for answers, and the reply it opened goes unless something was written in it", async () => {
    composeLanding.mockImplementationOnce(async () => ({ kind: "created", key: "d7" }) as never);
    drafted("d7", "reply");
    call.mockImplementationOnce(async () => null);
    discardIfEmpty.mockClear();
    choosing();
    await answerReply(7, yes);
    expect(discardIfEmpty).toHaveBeenCalledWith("d7");
    expect(answerPrepared).not.toHaveBeenCalled();
  });

  it("a stale card writes nothing", async () => {
    composeLanding.mockImplementationOnce(async () => ({ kind: "created", key: "d3" }) as never);
    call.mockImplementationOnce(async () => null);
    choosing();
    await answerReply(7, yes);
    expect(answerPrepared).not.toHaveBeenCalled();
  });

  it("R and `a` have nothing to use on a card of answers: they're a plain reply", async () => {
    setApp({ devAi: null, settings: { replies: { enabled: true } } as never });
    choosing();
    expect(replyReady(7)).toBe(false);
    await useReply(7);
    expect(composeLanding).not.toHaveBeenCalled();
  });
});

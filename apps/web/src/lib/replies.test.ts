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
const commitPrepared = vi.fn(() => true);
const answerWith = vi.fn();
vi.mock("~/lib/ai-draft", async (real) => ({ ...(await real<object>()), commitPrepared, answerWith }));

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
    useReplies.setState({ shown: { threadId: 7, phase: "ready", text: "Hola", row: {} as never } });
    setApp({ devAi: null, settings: { replies: { enabled: true } } as never });
    expect(replyReady(7)).toBe(true);
    setApp({ devAi: { anthropic: true, openai: false, jev: false }, settings: { replies: { enabled: true }, devAi: false } as never });
    expect(replyReady(7)).toBe(false);
    setApp({ devAi: null });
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
    useReplies.setState({ shown: { threadId: 7, phase: "ready", text: "Hola", row: { rowId: "r", revision: 0, to: [] } as never } });
    await useReply(7);
    expect(composeLanding).toHaveBeenLastCalledWith("reply", 7);
    chooseReplyAll(7, true);
    expect(replyChoice(7)).toBe("replyAll");
    // another conversation's choice isn't this one's
    expect(replyChoice(8)).toBe("reply");
    useReplies.setState({ shown: { threadId: 7, phase: "ready", text: "Hola", row: { rowId: "r", revision: 0, to: [] } as never } });
    await useReply(7);
    expect(composeLanding).toHaveBeenLastCalledWith("replyAll", 7);
    useReplies.setState({ shown: { threadId: 7, phase: "ready", text: "Hola", row: { rowId: "r", revision: 0, to: [] } as never } });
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

describe("plan 339: a pill is Use with an answer", () => {
  const yes = { kind: "yes" as const, label: "Yes, the 19th works" };
  const ready = () => useReplies.setState({ shown: { threadId: 7, phase: "ready", text: "Hola Ana, [tu respuesta].", row: { rowId: "r", revision: 0, to: [], answers: [yes] } as never } });
  beforeEach(() => {
    call.mockClear();
    composeLanding.mockClear();
    commitPrepared.mockClear();
    answerWith.mockClear();
    useReplies.setState({ shown: null, all: null });
  });

  it("lands as Use does, with the card's choice, then rewrites the words it put in with that answer", async () => {
    composeLanding.mockImplementationOnce(async () => ({ kind: "created", key: "d1" }) as never);
    call.mockImplementationOnce(async () => ({ rowId: "r", revision: 1, state: "used", body: "Hola Ana, [tu respuesta].", to: [], answers: [yes] }));
    ready();
    chooseReplyAll(7, true);
    await answerReply(7, yes);
    expect(composeLanding).toHaveBeenCalledWith("replyAll", 7);
    expect(call).toHaveBeenCalledWith("ai.replyAct", expect.objectContaining({ action: "use", rowId: "r", revision: 0 }));
    expect(commitPrepared).toHaveBeenCalledTimes(1);
    expect(answerWith).toHaveBeenCalledWith("d1", yes);
    expect(useReplies.getState().shown).toBeNull();
  });

  it("over words already in the draft, Use only offers the reply, and nothing is written", async () => {
    composeLanding.mockImplementationOnce(async () => ({ kind: "existing", key: "d2" }) as never);
    call.mockImplementationOnce(async () => ({ rowId: "r", revision: 1, state: "used", body: "Hola", to: [], answers: [yes] }));
    commitPrepared.mockImplementationOnce(() => false);
    ready();
    await answerReply(7, yes);
    expect(answerWith).not.toHaveBeenCalled();
  });

  it("a stale card writes nothing", async () => {
    composeLanding.mockImplementationOnce(async () => ({ kind: "created", key: "d3" }) as never);
    call.mockImplementationOnce(async () => null);
    ready();
    await answerReply(7, yes);
    expect(commitPrepared).not.toHaveBeenCalled();
    expect(answerWith).not.toHaveBeenCalled();
  });
});

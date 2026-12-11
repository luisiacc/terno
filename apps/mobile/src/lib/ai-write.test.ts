import { NO_AUTO, type DraftFields } from "@terno/client/draft-fields";
import { DraftSession } from "@terno/client/draft-session";
import { SHORTER } from "@terno/client/ai-write";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { fakeEngine, settle } from "../test/fake-engine";
import { WriteSession } from "./ai-write";

beforeAll(() => setLocale("en", en));

const fields = (over: Partial<DraftFields> = {}): DraftFields => ({
  accountId: 1, threadId: 7, mode: "reply", toText: "marta@example.com", ccText: "", bccText: "", auto: NO_AUTO,
  subject: "Re: Lease", subjectEdited: false, bodyText: "", bodyHtml: "", quotedText: "", includeQuote: true, inReplyToMessageId: 42, forwardOfMessageId: null, uiState: "open", ...over,
});

/** a compose the test answers by hand */
function setup(over: Partial<DraftFields> = {}, extra: Record<string, (p: Record<string, unknown>) => unknown> = {}) {
  let answer!: (v: unknown) => void;
  let refuse!: (e: unknown) => void;
  const e = fakeEngine({
    "ai.compose": () => new Promise((res, rej) => ((answer = res), (refuse = rej))),
    "drafts.save": () => ({ id: 5, generation: "g5", revision: 1 }),
    ...extra,
  });
  const draft = new DraftSession(e.rpc, fields(over));
  const frames: (() => void)[] = [];
  let n = 0;
  const write = new WriteSession(e.rpc, draft, { uuid: () => `id${++n}`, frame: (paint) => (frames.push(paint), () => frames.splice(frames.indexOf(paint), 1)), timezone: () => "Europe/Madrid" });
  const paint = () => frames.splice(0).forEach((f) => f());
  return { ...e, draft, write, answer: (v: unknown) => answer(v), refuse: (x: unknown) => refuse(x), paint };
}
const done = (text: string, subject: string | null = null) => ({ status: "done", text, subject, stop: "end", used: {}, checks: { specifics: [], placeholders: [] } });

describe("Write with AI in the composer (plan 380 §5)", () => {
  it("asks for the draft as it stands, with what to say and its tone; the text streams in a frame at a time", async () => {
    const s = setup({ bodyText: "signed" });
    expect(s.write.write({ said: "Say yes", tone: "brief", signature: "Luis" })).toBe(true);
    expect(s.write.writing).toBe(true);
    const asked = s.calls.find((c) => c.method === "ai.compose")!.params;
    expect(asked).toMatchObject({ requestId: "id2", session: "id1", kind: "reply", instruction: `Say yes\n\n${SHORTER}`, draft: "signed", signature: "Luis", timezone: "Europe/Madrid", answeringMessageId: 42 });
    s.emit("aiCompose", { requestId: "id2", text: "Hi " });
    s.emit("aiCompose", { requestId: "other", text: "nope" });
    s.emit("aiCompose", { requestId: "id2", text: "Marta" });
    expect(s.write.state.text).toBe("");
    s.paint();
    expect(s.write.state.text).toBe("Hi Marta");
    // nothing more while it writes
    expect(s.write.write({ said: "again", tone: null, signature: null })).toBe(false);
  });

  it("the answer replaces the body and fills an empty subject; one Undo brings back what the user wrote, and it's recorded as written", async () => {
    const s = setup({ mode: "new", threadId: null, subject: "", bodyText: "my notes", inReplyToMessageId: null });
    s.write.write({ said: "", tone: null, signature: null });
    expect(s.calls.find((c) => c.method === "ai.compose")!.params).toMatchObject({ needsSubject: true });
    s.answer(done("Dear Marta, …", "The lease"));
    await settle();
    expect(s.write.state).toEqual({ phase: "idle", text: "", problem: null, canUndo: true });
    expect(s.draft.fields).toMatchObject({ bodyText: "Dear Marta, …", subject: "The lease", subjectEdited: true });
    await settle();
    expect(s.calls.find((c) => c.method === "writing.commitGeneration")!.params).toEqual({ accountId: 1, draftId: 5, draftGeneration: "g5", address: "marta@example.com", text: "Dear Marta, …" });
    expect(s.write.undo()).toBe(true);
    expect(s.draft.fields).toMatchObject({ bodyText: "my notes", subject: "", subjectEdited: false });
    expect(s.write.state.canUndo).toBe(false);
    expect(s.write.undo()).toBe(false);
  });

  it("a subject already there stays; written twice over its own words, the Undo still brings back the user's", async () => {
    const s = setup({ bodyText: "mine" });
    s.write.write({ said: "", tone: null, signature: null });
    s.answer(done("First", "Ignored"));
    await settle();
    expect(s.draft.fields.subject).toBe("Re: Lease");
    s.write.write({ said: "warmer", tone: "warm", signature: null });
    expect(s.calls.filter((c) => c.method === "ai.compose").at(-1)!.params).toMatchObject({ draft: "First" });
    s.answer(done("Second"));
    await settle();
    s.write.undo();
    expect(s.draft.fields.bodyText).toBe("mine");
  });

  it("Stop cancels and leaves the draft as it was; a stop it didn't ask for says nothing", async () => {
    const s = setup({ bodyText: "keep me" });
    s.write.write({ said: "x", tone: null, signature: null });
    s.emit("aiCompose", { requestId: "id2", text: "partial" });
    s.write.stop();
    expect(s.calls.at(-1)).toEqual({ method: "ai.cancel", params: { requestId: "id2" } });
    expect(s.write.state.phase).toBe("idle");
    // the late answer and the late words are nobody's
    s.answer(done("late"));
    s.paint();
    await settle();
    expect(s.draft.fields.bodyText).toBe("keep me");
    expect(s.write.state.text).toBe("");

    s.write.write({ said: "x", tone: null, signature: null });
    s.refuse(Object.assign(new Error("stopped"), { code: "CANCELLED" }));
    await settle();
    expect(s.write.state).toMatchObject({ phase: "idle", problem: null });
  });

  it("a failure, an empty answer and a message still downloading each say so, with Try Again asking the same", async () => {
    const s = setup();
    s.write.write({ said: "x", tone: "formal", signature: null });
    s.refuse(Object.assign(new Error("raw"), { i18n: { key: "errors.ai.managed.busy" } }));
    await settle();
    expect(s.write.state).toMatchObject({ phase: "failed", problem: "Terno AI is busy right now. Try again in a moment." });
    expect(s.write.retry()).toBe(true);
    const [first, second] = s.calls.filter((c) => c.method === "ai.compose").map((c) => c.params.instruction);
    expect(second).toBe(first);
    s.answer(done("  "));
    await settle();
    expect(s.write.state).toMatchObject({ phase: "failed", problem: "The draft couldn’t be written. Try again." });
    s.write.retry();
    s.answer({ status: "waitingBody", messageId: 42 });
    await settle();
    expect(s.write.state).toMatchObject({ phase: "waitingBody", problem: "Still downloading this message" });
    s.write.dismiss();
    expect(s.write.state.phase).toBe("idle");
    expect(s.draft.fields.bodyText).toBe("");
  });

  it("the composer closing stops what's running and lets the session go, once; nothing is asked after", async () => {
    const s = setup();
    s.write.write({ said: "x", tone: null, signature: null });
    s.write.end("kept");
    expect(s.methods().slice(-2)).toEqual(["ai.cancel", "ai.composeEnd"]);
    expect(s.calls.at(-1)!.params).toEqual({ session: "id1" });
    expect(s.listening("aiCompose")).toBe(0);
    s.write.end("kept");
    expect(s.write.write({ said: "x", tone: null, signature: null })).toBe(false);
    expect(s.methods().filter((m) => m === "ai.composeEnd")).toHaveLength(1);

    // never asked: nothing to let go
    const quiet = setup();
    quiet.write.end("discarded");
    expect(quiet.methods()).toEqual([]);
  });

  it("a draft opened from a ready reply gives it back when taken back to nothing, or deleted; never when kept", async () => {
    const s = setup();
    let back = 0;
    s.write.linked(() => back++);
    expect(s.write.place("The reply")).toBe(true);
    expect(s.draft.fields.bodyText).toBe("The reply");
    s.write.undo();
    expect(back).toBe(1);
    s.write.end("deleted");
    expect(back).toBe(1);

    const d = setup();
    let gone = 0;
    d.write.linked(() => gone++);
    d.write.end("deleted");
    expect(gone).toBe(1);
    const k = setup();
    let kept = 0;
    k.write.linked(() => kept++);
    k.write.end("kept");
    expect(kept).toBe(0);
  });

  it("a draft held while it's sent can't be written in", () => {
    const s = setup();
    s.draft.freeze();
    expect(s.write.write({ said: "x", tone: null, signature: null })).toBe(false);
    expect(s.methods()).toEqual([]);
  });
});

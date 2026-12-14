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
const done = (text: string, subject: string | null = null, stop = "end") => ({ status: "done", text, subject, stop, used: {}, checks: { specifics: [], placeholders: [] } });
/** the composer as it is at a submission: Write offered, with this signature */
const on = (signature: string | null = null) => ({ offered: true, signature });

describe("Write with AI in the composer (plan 380 §5)", () => {
  it("asks for the draft as it stands, with what to say and its tone; the text streams in a frame at a time", async () => {
    const s = setup({ bodyText: "signed" });
    expect(s.write.write({ said: "Say yes", tone: "brief"}, on("Luis"))).toBe(true);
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
    expect(s.write.write({ said: "again", tone: null}, on())).toBe(false);
  });

  it("a draft opened for Ask's task keeps to its space and reads its reference mail on every run, Try Again too (plan 448, Codex 7)", async () => {
    const s = setup();
    s.write.forTask({ accounts: [2], references: [8] });
    s.write.write({ said: "thank them", tone: null }, on());
    const runs = () => s.calls.filter((c) => c.method === "ai.compose").map((c) => c.params);
    expect(runs()[0]).toMatchObject({ accounts: [2], sourceMessageIds: [8] });
    s.refuse({ code: "INTERNAL", message: "x" });
    await settle();
    expect(s.write.retry(on())).toBe(true);
    expect(runs()[1]).toMatchObject({ accounts: [2], sourceMessageIds: [8] });
  });

  it("the answer replaces the body and fills an empty subject; one Undo brings back what the user wrote, and it's recorded as written", async () => {
    const s = setup({ mode: "new", threadId: null, subject: "", bodyText: "my notes", inReplyToMessageId: null });
    s.write.write({ said: "", tone: null}, on());
    expect(s.calls.find((c) => c.method === "ai.compose")!.params).toMatchObject({ needsSubject: true });
    s.answer(done("Dear Marta, …", "The lease"));
    await settle();
    expect(s.write.state).toEqual({ phase: "idle", text: "", problem: null, canUndo: true, cutOff: false });
    expect(s.draft.fields).toMatchObject({ bodyText: "Dear Marta, …", subject: "The lease", subjectEdited: true });
    await settle();
    expect(s.calls.find((c) => c.method === "writing.commitGeneration")!.params).toEqual({ accountId: 1, draftId: 5, draftGeneration: "g5", address: "marta@example.com", text: "Dear Marta, …" });
    expect(s.write.undo()).toEqual({ edited: false });
    expect(s.draft.fields).toMatchObject({ bodyText: "my notes", subject: "", subjectEdited: false });
    expect(s.write.state.canUndo).toBe(false);
    expect(s.write.undo()).toBe(false);
  });

  it("a subject already there stays; written twice over its own words, the Undo still brings back the user's", async () => {
    const s = setup({ bodyText: "mine" });
    s.write.write({ said: "", tone: null}, on());
    s.answer(done("First", "Ignored"));
    await settle();
    expect(s.draft.fields.subject).toBe("Re: Lease");
    s.write.write({ said: "warmer", tone: "warm"}, on());
    expect(s.calls.filter((c) => c.method === "ai.compose").at(-1)!.params).toMatchObject({ draft: "First" });
    s.answer(done("Second"));
    await settle();
    s.write.undo();
    expect(s.draft.fields.bodyText).toBe("mine");
  });

  it("Stop cancels and leaves the draft as it was; a stop it didn't ask for says nothing", async () => {
    const s = setup({ bodyText: "keep me" });
    s.write.write({ said: "x", tone: null}, on());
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

    s.write.write({ said: "x", tone: null}, on());
    s.refuse(Object.assign(new Error("stopped"), { code: "CANCELLED" }));
    await settle();
    expect(s.write.state).toMatchObject({ phase: "idle", problem: null });
  });

  it("a failure, an empty answer and a message still downloading each say so, with Try Again asking the same", async () => {
    const s = setup();
    s.write.write({ said: "x", tone: "formal"}, on());
    s.refuse(Object.assign(new Error("raw"), { i18n: { key: "errors.ai.managed.busy" } }));
    await settle();
    expect(s.write.state).toMatchObject({ phase: "failed", problem: "Terno AI is busy right now. Try again in a moment." });
    expect(s.write.retry(on())).toBe(true);
    const [first, second] = s.calls.filter((c) => c.method === "ai.compose").map((c) => c.params.instruction);
    expect(second).toBe(first);
    s.answer(done("  "));
    await settle();
    expect(s.write.state).toMatchObject({ phase: "failed", problem: "The draft couldn’t be written. Try again." });
    s.write.retry(on());
    s.answer({ status: "waitingBody", messageId: 42 });
    await settle();
    expect(s.write.state).toMatchObject({ phase: "waitingBody", problem: "Still downloading this message" });
    s.write.dismiss();
    expect(s.write.state.phase).toBe("idle");
    expect(s.draft.fields.bodyText).toBe("");
  });

  it("the composer closing stops what's running and lets the session go, once; nothing is asked after", async () => {
    const s = setup();
    s.write.write({ said: "x", tone: null}, on());
    s.write.end("kept");
    expect(s.methods().slice(-2)).toEqual(["ai.cancel", "ai.composeEnd"]);
    expect(s.calls.at(-1)!.params).toEqual({ session: "id1" });
    expect(s.listening("aiCompose")).toBe(0);
    s.write.end("kept");
    expect(s.write.write({ said: "x", tone: null}, on())).toBe(false);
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
    expect(s.write.write({ said: "x", tone: null}, on())).toBe(false);
    expect(s.methods()).toEqual([]);
  });

  it("Restore puts back only the subject it filled, and words typed over its own come back with the snack's Undo (Astra's review, 1)", async () => {
    const s = setup({ mode: "new", threadId: null, subject: "", bodyText: "my notes", inReplyToMessageId: null });
    s.write.write({ said: "", tone: null }, on());
    s.answer(done("Dear Marta, …", "The lease"));
    await settle();
    s.draft.edit({ subject: "Lease renewal", subjectEdited: true });
    s.draft.edit({ bodyText: "Dear Marta, … see you Thursday" });
    expect(s.write.undo()).toEqual({ edited: true });
    // the subject the user wrote stays
    expect(s.draft.fields).toMatchObject({ bodyText: "my notes", subject: "Lease renewal" });
    expect(s.write.bringBack()).toBe(true);
    expect(s.draft.fields).toMatchObject({ bodyText: "Dear Marta, … see you Thursday", subject: "Lease renewal" });
    // and the Restore is there again, once
    expect(s.write.state.canUndo).toBe(true);
    expect(s.write.bringBack()).toBe(false);

    // the subject it filled, untouched, goes with the Restore and comes back with the edited words
    const u = setup({ mode: "new", threadId: null, subject: "", bodyText: "", inReplyToMessageId: null });
    u.write.write({ said: "x", tone: null }, on());
    u.answer(done("Draft", "Subj"));
    await settle();
    u.draft.edit({ bodyText: "Draft, edited" });
    expect(u.write.undo()).toEqual({ edited: true });
    expect(u.draft.fields).toMatchObject({ bodyText: "", subject: "", subjectEdited: false });
    expect(u.write.bringBack()).toBe(true);
    expect(u.draft.fields).toMatchObject({ bodyText: "Draft, edited", subject: "Subj" });

    // typed in after the Restore: the old words don't come back over the new
    const m = setup({ bodyText: "mine" });
    m.write.write({ said: "x", tone: null }, on());
    m.answer(done("AI words"));
    await settle();
    m.draft.edit({ bodyText: "AI words, edited" });
    m.write.undo();
    m.draft.edit({ bodyText: "mine, and more" });
    expect(m.write.bringBack()).toBe(false);
    expect(m.draft.fields.bodyText).toBe("mine, and more");
  });

  it("an edited Restore of a reply's draft doesn't give the reply back: its words are still one Undo away", async () => {
    const s = setup();
    let back = 0;
    s.write.linked(() => back++);
    s.write.place("The reply");
    s.draft.edit({ bodyText: "The reply, edited" });
    expect(s.write.undo()).toEqual({ edited: true });
    expect(back).toBe(0);
    expect(s.write.bringBack()).toBe(true);
  });

  it("each submission reads the composer as it is: Try Again takes the signature of the account it's from now, and nothing goes where Write isn't offered (review, 7)", async () => {
    const s = setup();
    expect(s.write.write({ said: "x", tone: null }, { offered: false, signature: "Luis" })).toBe(false);
    expect(s.methods()).toEqual([]);
    s.write.write({ said: "x", tone: null }, on("Luis"));
    s.refuse(new Error("raw"));
    await settle();
    expect(s.write.retry({ offered: false, signature: "Luis" })).toBe(false);
    expect(s.write.retry(on("Luis at Acme"))).toBe(true);
    expect(s.calls.filter((c) => c.method === "ai.compose").map((c) => c.params.signature)).toEqual(["Luis", "Luis at Acme"]);
  });

  it("what was asked is done with only once it has written: not after a Stop or a failure (review, 9)", async () => {
    const s = setup();
    let written = 0;
    const ask = { said: "Say yes", tone: null, written: () => written++ };
    s.write.write(ask, on());
    s.write.stop();
    s.write.write(ask, on());
    s.refuse(new Error("raw"));
    await settle();
    expect(written).toBe(0);
    s.write.retry(on());
    s.answer(done("Yes."));
    await settle();
    expect(written).toBe(1);
  });

  it("an answer cut off at the model's length is kept, and says so (review, 11)", async () => {
    const s = setup();
    s.write.write({ said: "x", tone: null }, on());
    s.answer(done("Dear Marta, the lease", null, "length"));
    await settle();
    expect(s.write.state).toMatchObject({ phase: "idle", canUndo: true, cutOff: true });
    expect(s.draft.fields.bodyText).toBe("Dear Marta, the lease");
    s.write.undo();
    expect(s.write.state.cutOff).toBe(false);
  });
});

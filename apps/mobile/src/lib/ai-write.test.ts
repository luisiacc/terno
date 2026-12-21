import { NO_AUTO, type DraftFields } from "@terno/client/draft-fields";
import { DraftSession } from "@terno/client/draft-session";
import { SHORTER, WARMER } from "@terno/client/ai-write";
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
  let clock = 1000;
  const write = new WriteSession(e.rpc, draft, { uuid: () => `id${++n}`, frame: (paint) => (frames.push(paint), () => frames.splice(frames.indexOf(paint), 1)), clock: () => clock, timezone: () => "Europe/Madrid" });
  /** one frame, `ms` after the last */
  const paint = (ms = 16) => {
    clock += ms;
    frames.splice(0).forEach((f) => f());
  };
  /** the answer settles and what's left of the stream runs out, a frame at a time */
  const drain = async () => {
    await settle();
    for (let i = 0; i < 400 && frames.length; i++) paint();
    await settle();
  };
  return { ...e, draft, write, answer: (v: unknown) => answer(v), refuse: (x: unknown) => refuse(x), paint, drain, frames };
}
const done = (text: string, subject: string | null = null, stop = "end", fills?: (string | null)[]) => ({ status: "done", text, subject, stop, used: {}, checks: { specifics: [], placeholders: [] }, ...(fills ? { fills } : {}) });
const said = (instruction: string) => ({ op: { kind: "asIs" as const, instruction } });
/** the composer as it is at a submission: Write offered, with this signature */
const on = (signature: string | null = null) => ({ offered: true, signature });

describe("Write with AI in the composer (plan 380 §5)", () => {
  it("asks for the draft as it stands, with what to say and its tone; the text streams in a frame at a time", async () => {
    const s = setup({ bodyText: "signed" });
    expect(s.write.write({ op: { kind: "refine", previous: "signed", tone: "brief" } }, on("Luis"))).toBe(true);
    expect(s.write.writing).toBe(true);
    const asked = s.calls.find((c) => c.method === "ai.compose")!.params;
    expect(asked).toMatchObject({ requestId: "id2", session: "id1", kind: "reply", instruction: SHORTER, previousDraft: "signed", signature: "Luis", timezone: "Europe/Madrid", answeringMessageId: 42 });
    s.emit("aiCompose", { requestId: "id2", text: "Hi " });
    s.emit("aiCompose", { requestId: "other", text: "nope" });
    s.emit("aiCompose", { requestId: "id2", text: "Marta, " });
    expect(s.write.stream.text()).toBe("");
    // let out at a reading pace, a whole word at a time
    s.paint();
    for (let i = 0; i < 30; i++) s.paint();
    expect(s.write.stream.text()).toBe("Hi Marta,");
    // nothing more while it writes
    expect(s.write.write(said("again"), on())).toBe(false);
  });

  it("a draft opened for Ask's task keeps to its space and reads its reference mail on every run, Try Again too (plan 448, Codex 7)", async () => {
    const s = setup();
    s.write.forTask({ accounts: [2], references: [8] });
    s.write.write(said("thank them"), on());
    const runs = () => s.calls.filter((c) => c.method === "ai.compose").map((c) => c.params);
    expect(runs()[0]).toMatchObject({ accounts: [2], sourceMessageIds: [8] });
    s.refuse({ code: "INTERNAL", message: "x" });
    await settle();
    expect(s.write.retry(on())).toBe(true);
    expect(runs()[1]).toMatchObject({ accounts: [2], sourceMessageIds: [8] });
  });

  it("a change of sender while writing keeps the original words", async () => {
    const s = setup({ bodyText: "notes", sendAs: "help@example.test" });
    s.write.write(said(""), on());
    expect(s.calls.find((c) => c.method === "ai.compose")!.params).toMatchObject({ sendAs: "help@example.test" });
    s.draft.edit({ sendAs: null });
    s.answer(done("From support"));
    await s.drain();
    expect(s.draft.fields.bodyText).toBe("notes");
    expect(s.write.state.notice).toBe(en["aiDraft.senderChanged"]);
  });

  it("the answer replaces the body and fills an empty subject; one Undo brings back what the user wrote, and it's recorded as written", async () => {
    const s = setup({ mode: "new", threadId: null, subject: "", bodyText: "my notes", inReplyToMessageId: null });
    s.write.write(said(""), on());
    expect(s.calls.find((c) => c.method === "ai.compose")!.params).toMatchObject({ needsSubject: true });
    s.answer(done("Dear Marta, …", "The lease"));
    await s.drain();
    expect(s.write.state).toEqual({ phase: "idle", into: "body", problem: null, notice: null, canUndo: true, cutOff: false, suggestion: null, last: "write" });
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
    s.write.write(said(""), on());
    s.answer(done("First", "Ignored"));
    await s.drain();
    expect(s.draft.fields.subject).toBe("Re: Lease");
    s.write.refine("warm", on());
    expect(s.calls.filter((c) => c.method === "ai.compose").at(-1)!.params).toMatchObject({ previousDraft: "First", instruction: WARMER });
    s.answer(done("Second"));
    await s.drain();
    s.write.undo();
    expect(s.draft.fields.bodyText).toBe("mine");
  });

  it("Stop cancels and leaves the draft as it was; a stop it didn't ask for says nothing", async () => {
    const s = setup({ bodyText: "keep me" });
    s.write.write(said("x"), on());
    s.emit("aiCompose", { requestId: "id2", text: "partial" });
    s.write.stop();
    expect(s.calls.at(-1)).toEqual({ method: "ai.cancel", params: { requestId: "id2" } });
    expect(s.write.state.phase).toBe("idle");
    // the late answer and the late words are nobody's
    s.answer(done("late"));
    s.paint();
    await settle();
    expect(s.draft.fields.bodyText).toBe("keep me");
    expect(s.write.stream.text()).toBe("");

    s.write.write(said("x"), on());
    s.refuse(Object.assign(new Error("stopped"), { code: "CANCELLED" }));
    await settle();
    expect(s.write.state).toMatchObject({ phase: "idle", problem: null });
  });

  it("a failure, an empty answer and a message still downloading each say so, with Try Again asking the same", async () => {
    const s = setup();
    s.write.write(said("x"), on());
    s.refuse(Object.assign(new Error("raw"), { i18n: { key: "errors.ai.managed.busy" } }));
    await settle();
    expect(s.write.state).toMatchObject({ phase: "failed", problem: "Terno AI is busy right now. Try again in a moment." });
    expect(s.write.retry(on())).toBe(true);
    const [first, second] = s.calls.filter((c) => c.method === "ai.compose").map((c) => c.params.instruction);
    expect(second).toBe(first);
    s.answer(done("  "));
    await s.drain();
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
    s.write.write(said("x"), on());
    s.write.end("kept");
    expect(s.methods().slice(-2)).toEqual(["ai.cancel", "ai.composeEnd"]);
    expect(s.calls.at(-1)!.params).toEqual({ session: "id1" });
    expect(s.listening("aiCompose")).toBe(0);
    s.write.end("kept");
    expect(s.write.write(said("x"), on())).toBe(false);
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
    expect(s.write.write(said("x"), on())).toBe(false);
    expect(s.methods()).toEqual([]);
  });

  it("Restore puts back only the subject it filled, and words typed over its own come back with the snack's Undo (Astra's review, 1)", async () => {
    const s = setup({ mode: "new", threadId: null, subject: "", bodyText: "my notes", inReplyToMessageId: null });
    s.write.write(said(""), on());
    s.answer(done("Dear Marta, …", "The lease"));
    await s.drain();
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
    u.write.write(said("x"), on());
    u.answer(done("Draft", "Subj"));
    await u.drain();
    u.draft.edit({ bodyText: "Draft, edited" });
    expect(u.write.undo()).toEqual({ edited: true });
    expect(u.draft.fields).toMatchObject({ bodyText: "", subject: "", subjectEdited: false });
    expect(u.write.bringBack()).toBe(true);
    expect(u.draft.fields).toMatchObject({ bodyText: "Draft, edited", subject: "Subj" });

    // typed in after the Restore: the old words don't come back over the new
    const m = setup({ bodyText: "mine" });
    m.write.write(said("x"), on());
    m.answer(done("AI words"));
    await m.drain();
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
    expect(s.write.write(said("x"), { offered: false, signature: "Luis" })).toBe(false);
    expect(s.methods()).toEqual([]);
    s.write.write(said("x"), on("Luis"));
    s.refuse(new Error("raw"));
    await settle();
    expect(s.write.retry({ offered: false, signature: "Luis" })).toBe(false);
    expect(s.write.retry(on("Luis at Acme"))).toBe(true);
    expect(s.calls.filter((c) => c.method === "ai.compose").map((c) => c.params.signature)).toEqual(["Luis", "Luis at Acme"]);
  });

  it("what was asked is done with only once it has written: not after a Stop or a failure (review, 9)", async () => {
    const s = setup();
    let written = 0;
    const ask = { ...said("Say yes"), written: () => written++ };
    s.write.write(ask, on());
    s.write.stop();
    s.write.write(ask, on());
    s.refuse(new Error("raw"));
    await settle();
    expect(written).toBe(0);
    s.write.retry(on());
    s.answer(done("Yes."));
    await s.drain();
    expect(written).toBe(1);
  });

  it("an answer cut off at the model's length is kept, and says so (review, 11)", async () => {
    const s = setup();
    s.write.write(said("x"), on());
    s.answer(done("Dear Marta, the lease", null, "length"));
    await s.drain();
    expect(s.write.state).toMatchObject({ phase: "idle", canUndo: true, cutOff: true });
    expect(s.draft.fields.bodyText).toBe("Dear Marta, the lease");
    s.write.undo();
    expect(s.write.state.cutOff).toBe(false);
  });
});

describe("plan 462: the one button", () => {
  const composeCalls = (s: ReturnType<typeof setup>) => s.calls.filter((c) => c.method === "ai.compose").map((c) => c.params);

  it("an empty reply drafts it from the conversation; an empty new message has nothing to write from", async () => {
    const s = setup();
    expect(s.write.press(on())).toBe(true);
    expect(composeCalls(s)[0]).toMatchObject({ instruction: "" });
    expect(composeCalls(s)[0]).not.toHaveProperty("draft");
    const n = setup({ mode: "new", threadId: null, inReplyToMessageId: null });
    expect(n.write.press(on())).toBe(false);
    expect(n.methods()).toEqual([]);
  });

  it("a note is the instruction and goes: the mail takes its place, one Undo brings the note back exactly", async () => {
    const note = "tell her thursday at 10 works and that I'll attach the lease";
    const s = setup({ bodyText: note });
    s.write.press(on());
    expect(composeCalls(s)[0]).toMatchObject({ instruction: note });
    expect(composeCalls(s)[0]).not.toHaveProperty("draft");
    s.answer(done("Hi Marta, Thursday at 10 works for me."));
    await s.drain();
    expect(s.draft.fields.bodyText).toBe("Hi Marta, Thursday at 10 works for me.");
    expect(s.write.state).toMatchObject({ last: "write", canUndo: true });
    // Warmer, then Shorter: each rewrites the one before, and one Undo still goes back to the note
    s.write.refine("warm", on());
    expect(composeCalls(s)[1]).toMatchObject({ previousDraft: "Hi Marta, Thursday at 10 works for me.", instruction: WARMER });
    s.answer(done("Hi Marta! Thursday at 10 is perfect."));
    await s.drain();
    s.write.refine("brief", on());
    expect(composeCalls(s)[2]).toMatchObject({ previousDraft: "Hi Marta! Thursday at 10 is perfect.", instruction: SHORTER });
    s.answer(done("Thursday at 10 works."));
    await s.drain();
    expect(s.write.undo()).toEqual({ edited: false });
    expect(s.draft.fields.bodyText).toBe(note);
    // typed over since it wrote: the refinements aren't for it any more
    const t2 = setup({ bodyText: note });
    t2.write.press(on());
    t2.answer(done("Hi Marta."));
    await t2.drain();
    t2.draft.edit({ bodyText: "Hi Marta. And thanks!" });
    expect(t2.write.refine("warm", on())).toBe(false);
  });

  it("their own mail is never written over: Improve's fuller one waits on its card until Use, outside the draft", async () => {
    const mine = "Hi Marta,\n\nThursday is fine. I'll send the papers.\n\nLuis";
    const s = setup({ bodyText: mine });
    s.write.press(on());
    expect(composeCalls(s)[0]).toMatchObject({ instruction: "", draft: mine });
    expect(s.write.state).toMatchObject({ phase: "writing", into: "suggestion" });
    s.emit("aiCompose", { requestId: "id2", text: "Hi Marta, Thursday at 10 works. " });
    s.answer(done("Hi Marta, Thursday at 10 works. I'll send the signed lease and my ID."));
    await s.drain();
    expect(s.draft.fields.bodyText).toBe(mine);
    expect(s.write.state).toMatchObject({ phase: "idle", suggestion: "Hi Marta, Thursday at 10 works. I'll send the signed lease and my ID." });
    // nothing saved or recorded for a suggestion
    expect(s.methods()).not.toContain("writing.commitGeneration");
    // Shorter on the card rewrites the suggestion, still on the card
    s.draft.edit({ sendAs: "desk@example.test" });
    s.write.refine("brief", on());
    expect(composeCalls(s)[1]).toMatchObject({ sendAs: "desk@example.test", previousDraft: "Hi Marta, Thursday at 10 works. I'll send the signed lease and my ID." });
    expect(s.write.state.into).toBe("suggestion");
    s.answer(done("Thursday at 10 works. Lease and ID coming."));
    await s.drain();
    expect(s.draft.fields.bodyText).toBe(mine);
    expect(s.write.useSuggestion()).toBe(true);
    expect(s.draft.fields.bodyText).toBe("Thursday at 10 works. Lease and ID coming.");
    await settle();
    expect(s.methods()).toContain("writing.commitGeneration");
    s.write.undo();
    expect(s.draft.fields.bodyText).toBe(mine);

    // ✕: it goes, and the draft is as it was
    const x = setup({ bodyText: mine });
    x.write.press(on());
    x.answer(done("Fuller."));
    await x.drain();
    x.write.dropSuggestion();
    expect(x.write.state.suggestion).toBeNull();
    expect(x.draft.fields.bodyText).toBe(mine);
  });

  it("gaps are filled in place, each as it comes, in one edit; a gap the conversation doesn't hold stays as written", async () => {
    const text = "Hi Marta,\n\nThe flat is at [address]. See you [day].\n\nLuis";
    const s = setup({ bodyText: text });
    s.write.press(on());
    const asked = composeCalls(s)[0]!;
    expect(asked).toMatchObject({ instruction: "", fill: { text } });
    expect(asked).not.toHaveProperty("draft");
    const gaps = (asked.fill as { gaps: { from: number; to: number }[] }).gaps;
    expect(gaps.map((g) => text.slice(g.from, g.to))).toEqual(["[address]", "[day]"]);
    s.emit("aiFill", { requestId: "id2", gap: 1, text: "Calle Fuencarral", done: false });
    s.paint();
    expect(s.write.stream.text()).toContain("The flat is at Calle Fuencarral. See you [day].");
    s.answer(done("", null, "end", ["Calle Fuencarral 12", ""]));
    await s.drain();
    expect(s.draft.fields.bodyText).toBe("Hi Marta,\n\nThe flat is at Calle Fuencarral 12. See you [day].\n\nLuis");
    expect(s.write.state).toMatchObject({ last: "fill", canUndo: true, notice: "1 gap is as you wrote it: the conversation doesn’t say." });
    // never a whole-mail rewrite after a fill
    expect(s.write.refine("warm", on())).toBe(false);
    s.write.undo();
    expect(s.draft.fields.bodyText).toBe(text);

    // nothing filled: the draft doesn't change, and it says why
    const none = setup({ bodyText: text });
    none.write.press(on());
    none.answer(done("", null, "end", ["", null]));
    await none.drain();
    expect(none.draft.fields.bodyText).toBe(text);
    expect(none.write.state).toMatchObject({ canUndo: false, notice: "The conversation doesn’t say what goes in these gaps, so they’re as you wrote them." });
  });

  it("what the rules can't tell is read by the fast model first; Stop drops its late answer, and nothing is written", async () => {
    const note = "thursday works, sending lease + id";
    let verdict!: (v: unknown) => void;
    const s = setup({ bodyText: note }, { "ai.readDraft": () => new Promise((r) => (verdict = r)) });
    expect(s.write.press(on())).toBe(true);
    expect(s.write.state.phase).toBe("reading");
    expect(s.calls.find((c) => c.method === "ai.readDraft")!.params).toMatchObject({ text: note, accountId: 1, threadId: 7 });
    s.write.stop();
    // the backend lets the read's request go too (Codex's code review, 10)
    expect(s.calls.at(-1)).toEqual({ method: "ai.cancel", params: { requestId: "id2" } });
    verdict({ kind: "instruction", gaps: [] });
    await settle();
    expect(s.methods()).not.toContain("ai.compose");
    expect(s.write.state.phase).toBe("idle");

    // read as a note: written from it
    const r = setup({ bodyText: note }, { "ai.readDraft": () => ({ kind: "instruction", gaps: [] }) });
    r.write.press(on());
    await settle();
    expect(composeCalls(r)[0]).toMatchObject({ instruction: note });
    // the model can't answer: taken as their own email (Improve), never sent anywhere else
    const f = setup({ bodyText: note }, { "ai.readDraft": () => Promise.reject(new Error("down")) });
    f.write.press(on());
    await settle();
    expect(composeCalls(f)[0]).toMatchObject({ instruction: "", draft: note });
  });

  it("the words let out never run ahead of the answer, and end exactly on its text", async () => {
    const s = setup();
    s.write.press(on());
    s.emit("aiCompose", { requestId: "id2", text: "Hi Marta, Thursday at 10 works for me. " });
    s.paint();
    s.paint();
    const early = s.write.stream.text;
    expect(early.length).toBeLessThan("Hi Marta, Thursday at 10 works for me.".length);
    // the result corrects the stream: what lands is the result's
    s.answer(done("Hi Marta, Thursday at 10 works for me. See you then, Luis"));
    await s.drain();
    expect(s.draft.fields.bodyText).toBe("Hi Marta, Thursday at 10 works for me. See you then, Luis");
    expect(s.frames).toHaveLength(0);
  });

  it("a body read as a note stays one after Stop, a failure or Undo, so Send can ask before it goes (Codex's code review, 2)", async () => {
    const note = "thursday works, sending lease + id";
    const s = setup({ bodyText: note }, { "ai.readDraft": () => ({ kind: "instruction", gaps: [] }) });
    expect(s.write.isNote(note)).toBe(false);
    s.write.press(on());
    await settle();
    s.write.stop();
    expect(s.draft.fields.bodyText).toBe(note);
    expect(s.write.isNote(note)).toBe(true);
    expect(s.write.isNote("thursday works")).toBe(false);
  });

  it("plan 505: a note typed while the AI was there, never written from, is still one after it's hidden; typed with no AI, it's an email", () => {
    const note = "tell her yes, and ask for the address";
    const s = setup({ bodyText: note });
    expect(s.write.isNote(note)).toBe(false);
    s.write.offered();
    expect(s.write.isNote(note)).toBe(true);
    // (its words changed since, and the user's own email)
    expect(s.write.isNote(`${note} too`)).toBe(true);
    expect(s.write.isNote("Hi Ana,\n\nYes, Monday works for me. See you then.\n\nLuis")).toBe(false);
  });

  it("Try Again over words changed since asks from the body as it is now; Use over changed words is refused (Codex's code review, 6)", async () => {
    const s = setup({ bodyText: "tell her thursday" }, { "ai.readDraft": () => ({ kind: "instruction", gaps: [] }) });
    s.write.press(on());
    await settle();
    expect(composeCalls(s)[0]).toMatchObject({ instruction: "tell her thursday" });
    s.refuse({ code: "INTERNAL", message: "x" });
    await settle();
    s.draft.edit({ bodyText: "tell her friday" });
    expect(s.write.retry(on())).toBe(true);
    await settle();
    expect(composeCalls(s).at(-1)).toMatchObject({ instruction: "tell her friday" });

    const mine = "Hi Marta, Thursday at 10 works. I'll send the signed lease and my ID tomorrow morning. Luis";
    const u = setup({ bodyText: mine });
    u.write.press(on());
    u.answer(done("Fuller."));
    await u.drain();
    // a snippet went in after the suggestion was written
    u.draft.edit({ bodyText: `${mine}\n\nP.S. snippet` });
    expect(u.write.useSuggestion()).toBe(false);
    expect(u.draft.fields.bodyText).toBe(`${mine}\n\nP.S. snippet`);
    expect(u.write.state.suggestion).toBeNull();
  });

  it("a stream paused on a word still arriving asks for no frames until more comes (Codex's code review, 11)", async () => {
    const s = setup();
    s.write.press(on());
    s.emit("aiCompose", { requestId: "id2", text: "Hi Marta, " });
    for (let i = 0; i < 100 && s.frames.length; i++) s.paint();
    expect(s.write.stream.text()).toBe("Hi Marta,");
    expect(s.frames).toHaveLength(0);
    s.emit("aiCompose", { requestId: "id2", text: "see you " });
    expect(s.frames).toHaveLength(1);
    for (let i = 0; i < 100 && s.frames.length; i++) s.paint();
    expect(s.write.stream.text()).toBe("Hi Marta, see you");
  });

  it("Try Again after a failed draft of an empty reply, typed in since, asks from what was typed (Codex's round 2, 3)", async () => {
    const s = setup({}, { "ai.readDraft": () => ({ kind: "instruction", gaps: [] }) });
    s.write.press(on());
    s.refuse({ code: "INTERNAL", message: "x" });
    await settle();
    s.draft.edit({ bodyText: "tell her thursday" });
    expect(s.write.retry(on())).toBe(true);
    await settle();
    expect(composeCalls(s).at(-1)).toMatchObject({ instruction: "tell her thursday" });
  });
});


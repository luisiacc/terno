import type { Account, PreparedReply, ThreadDetail } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeEngine, settle } from "../test/fake-engine";
import { answersShown, prepares, ReplyCard, replyArrival, type ReplyArrival, type ReplyContext, type ReplyShown } from "./ai-replies";
import { composer } from "./composer";
import { landReply } from "./reply-land";

beforeAll(() => setLocale("en", en));

const NOW = 1_800_000_000_000;
const yuki = { name: "Yuki", email: "yuki@acme.studio" };
const me = { name: "Luis", email: "luis@acme.studio" };
const message = (id: number, bodyState = "full") => ({ id, accountId: 2, isSent: false, from: yuki, to: [me], cc: [], subject: "Propuesta", date: 1, bodyText: "¿El jueves?", bodyState, snippet: "", attachments: [] });
const detail = (o: { messages?: ReturnType<typeof message>[]; waitingSince?: number | null; inSpam?: boolean; inTrash?: boolean } = {}) =>
  ({ thread: { id: 7, accountId: 2, subject: "Propuesta", waitingSince: o.waitingSince === undefined ? NOW - 1000 : o.waitingSince, inSpam: o.inSpam ?? false, inTrash: o.inTrash ?? false }, messages: o.messages ?? [message(3)] }) as unknown as ThreadDetail;
const ctx = (over: Partial<ReplyContext> = {}): ReplyContext => ({ offered: true, preview: false, drafted: false, composing: false, mine: [me.email], ...over });
const row = (over: Partial<PreparedReply> = {}) => ({ rowId: "row1", threadId: 7, revision: 1, state: "ready", body: "Sí, el jueves.", answers: [], answeringMessageId: 3, to: [yuki], cc: [], ...over }) as PreparedReply;
const accounts = [{ id: 2, email: me.email }] as Account[];

const card = (answers: Record<string, (p: Record<string, unknown>) => unknown>) => {
  const e = fakeEngine(answers);
  return { ...e, card: new ReplyCard(e.rpc, 7, { timezone: () => "Europe/Madrid", now: () => NOW }) };
};

describe("the reader's reply answers (plan 380 §4)", () => {
  it("is asked only for a conversation that waits, outside spam and trash, never in a preview or with a draft, and only where offered", () => {
    expect(prepares(detail(), ctx(), NOW)).toBe(true);
    expect(prepares(detail({ waitingSince: null }), ctx(), NOW)).toBe(false);
    expect(prepares(detail({ waitingSince: NOW - 40 * 86_400_000 }), ctx(), NOW)).toBe(false);
    expect(prepares(detail({ inSpam: true }), ctx(), NOW)).toBe(false);
    expect(prepares(detail({ inTrash: true }), ctx(), NOW)).toBe(false);
    expect(prepares(detail(), ctx({ preview: true }), NOW)).toBe(false);
    expect(prepares(detail(), ctx({ drafted: true }), NOW)).toBe(false);
    // its drafts not read yet: one may be there
    expect(prepares(detail(), ctx({ drafted: null }), NOW)).toBe(false);
    expect(prepares(detail(), ctx({ composing: true }), NOW)).toBe(false);
    expect(prepares(detail(), ctx({ offered: false }), NOW)).toBe(false);
  });

  it("asks once for the last message to you, with Reply's recipients; aiReply brings the writing and the ready row", async () => {
    const c = card({ "ai.prepareReply": () => ({ status: "started" }) });
    c.card.shows(detail(), ctx());
    c.card.shows(detail(), ctx());
    await settle();
    expect(c.methods()).toEqual(["ai.prepareReply"]);
    expect(c.calls[0]!.params).toEqual({ threadId: 7, accountId: 2, to: [yuki], cc: [], timezone: "Europe/Madrid" });
    c.emit("aiReply", { threadId: 8, phase: "writing", text: "other" });
    expect(c.card.state).toBeNull();
    c.emit("aiReply", { threadId: 7, phase: "writing", text: "Sí," });
    expect(c.card.state).toEqual({ phase: "writing", text: "Sí," });
    c.emit("aiReply", { threadId: 7, phase: "ready", row: row({ body: null, answers: [{ kind: "yes", label: "Signed" }, { kind: "no", label: "Not yet" }] }) });
    // prepared while the reader was open: its answers arrive (plan 477 §4); one there as it opened doesn't (below)
    expect(c.card.state).toMatchObject({ phase: "ready", row: { answers: [{ label: "Signed" }, { label: "Not yet" }] }, arrived: true });
    c.emit("aiReply", { threadId: 0, phase: "cleared" });
    expect(c.card.state).toBeNull();
  });

  it("a ready answer shows at once; a body still downloading asks again once it's here", async () => {
    let first = true;
    const c = card({ "ai.prepareReply": () => (first ? ((first = false), { status: "waitingBody", messageId: 3 }) : { status: "ready", row: row() }) });
    c.card.shows(detail({ messages: [message(3, "pending")] }), ctx());
    await settle();
    expect(c.card.state).toBeNull();
    c.card.shows(detail({ messages: [message(3, "full")] }), ctx());
    await settle();
    expect(c.methods()).toEqual(["ai.prepareReply", "ai.prepareReply"]);
    expect(c.card.state).toEqual({ phase: "ready", row: row() });
  });

  it("another message, or the conversation no longer waiting, takes it away and leaves; leaving the reader leaves too", async () => {
    const c = card({ "ai.prepareReply": () => ({ status: "ready", row: row() }) });
    c.card.shows(detail(), ctx());
    await settle();
    c.card.shows(detail({ messages: [message(3), message(4)] }), ctx());
    expect(c.card.state).toBeNull();
    expect(c.methods()).toEqual(["ai.prepareReply", "ai.replyLeave"]);
    // and nothing starts again by itself
    c.card.shows(detail({ messages: [message(3), message(4)] }), ctx());
    await settle();
    expect(c.methods()).toHaveLength(2);

    const d = card({ "ai.prepareReply": () => ({ status: "started" }) });
    d.card.shows(detail(), ctx());
    await settle();
    d.card.close();
    expect(d.methods()).toEqual(["ai.prepareReply", "ai.replyLeave"]);
    expect(d.listening("aiReply")).toBe(0);
    // never asked: nothing to leave
    const e = card({});
    e.card.shows(detail({ waitingSince: null }), ctx());
    e.card.close();
    expect(e.methods()).toEqual([]);
  });

  it("withdraws a prepared reply on revocation and ignores its late events", async () => {
    const c = card({ "ai.prepareReply": () => ({ status: "ready", row: row() }) });
    c.card.shows(detail(), { ...ctx(), sendAs: "desk@example.test" });
    await settle();
    expect(c.card.state?.phase).toBe("ready");
    c.card.shows(detail(), ctx());
    c.emit("aiReply", { threadId: 7, phase: "ready", row: row() });
    expect(c.card.state).toBeNull();
    expect(c.methods()).toContain("ai.replyLeave");
  });

  it("Reply opened by hand while it writes stops it (not dismissed); a ready one stays", async () => {
    const c = card({ "ai.prepareReply": () => ({ status: "started" }) });
    c.card.shows(detail(), ctx());
    await settle();
    c.emit("aiReply", { threadId: 7, phase: "writing", text: "Sí" });
    c.card.composing();
    expect(c.card.state).toBeNull();
    expect(c.calls.at(-1)).toEqual({ method: "ai.replyStop", params: { threadId: 7, dismiss: false } });
  });

  it("waits for the conversation's drafts before asking, and a draft saved beside a ready one takes it away (Astra's review, 5)", async () => {
    const c = card({ "ai.prepareReply": () => ({ status: "ready", row: row() }) });
    c.card.shows(detail(), ctx({ drafted: null }));
    await settle();
    expect(c.methods()).toEqual([]);
    c.card.shows(detail(), ctx());
    await settle();
    expect(c.card.state).toMatchObject({ phase: "ready" });
    c.card.shows(detail(), ctx({ drafted: true }));
    expect(c.card.state).toBeNull();
    expect(c.methods()).toEqual(["ai.prepareReply", "ai.replyLeave"]);
  });

  it("Reply opened by hand before a word is written stops it, and what comes of it late is nobody's (review, 6)", async () => {
    let answer!: (v: unknown) => void;
    const c = card({ "ai.prepareReply": () => new Promise((r) => (answer = r)) });
    c.card.shows(detail(), ctx());
    c.card.composing();
    expect(c.calls.at(-1)).toEqual({ method: "ai.replyStop", params: { threadId: 7, dismiss: false } });
    answer({ status: "ready", row: row() });
    await settle();
    c.emit("aiReply", { threadId: 7, phase: "writing", text: "late" });
    expect(c.card.state).toBeNull();

    // waiting for a body: the body coming asks nothing
    const w = card({ "ai.prepareReply": () => ({ status: "waitingBody", messageId: 3 }) });
    w.card.shows(detail({ messages: [message(3, "pending")] }), ctx());
    await settle();
    w.card.composing();
    w.card.shows(detail({ messages: [message(3, "full")] }), ctx());
    await settle();
    expect(w.methods()).toEqual(["ai.prepareReply", "ai.replyStop"]);

    // before anything was asked: nothing is, after
    const b = card({ "ai.prepareReply": () => ({ status: "started" }) });
    b.card.composing();
    b.card.shows(detail(), ctx());
    await settle();
    expect(b.methods()).toEqual([]);
  });

  it("a body that came while it was asked is seen when the answer says it's still downloading (review, 8)", async () => {
    let first: ((v: unknown) => void) | null = null;
    const c = card({ "ai.prepareReply": () => (first === null ? new Promise((r) => (first = r)) : { status: "ready", row: row() }) });
    c.card.shows(detail({ messages: [message(3, "pending")] }), ctx());
    c.card.shows(detail({ messages: [message(3, "full")] }), ctx());
    first!({ status: "waitingBody", messageId: 3 });
    await settle();
    await settle();
    expect(c.methods()).toEqual(["ai.prepareReply", "ai.prepareReply"]);
    expect(c.card.state).toEqual({ phase: "ready", row: row() });
  });
});

describe("Use and a pill land in the reply composer (plan 339 on the phone)", () => {
  beforeEach(async () => {
    const open = composer.current();
    if (open) await composer.discard(open);
  });

  const land = async (answers: Record<string, (p: Record<string, unknown>) => unknown>, shown: PreparedReply) => {
    const c = card({ "ai.prepareReply": () => ({ status: "ready", row: shown }), "drafts.save": () => ({ id: 9, generation: "g", revision: 1 }), "drafts.delete": () => ({ ok: true }), ...answers });
    c.card.shows(detail(), ctx());
    await settle();
    let stale = 0;
    let changed = 0;
    const go = (answer: Parameters<typeof landReply>[0]["answer"]) => landReply({ rpc: c.rpc, card: c.card, detail: detail(), accounts, answer, now: () => ({ offered: true, signature: "Luis" }), stale: () => stale++, changed: () => changed++ });
    return { ...c, go, stale: () => stale, changed: () => changed };
  };

  it("uses the same recipients as the draft when Reply-To contains a verified alias", async () => {
    const alias = { name: "Studio", email: "studio@example.test", isDefault: false };
    const owners = [{ ...accounts[0]!, sendAs: [alias] }];
    const incoming = detail();
    incoming.messages[0]!.replyTo = [alias, yuki];
    const c = await land({ "ai.replyAct": () => ({ ...row(), revision: 2, state: "used" }) }, row());
    await landReply({ rpc: c.rpc, card: c.card, detail: incoming, accounts: owners, answer: null, now: () => ({ offered: true, signature: null }), stale: () => {}, changed: () => {} });
    expect(c.calls.find((x) => x.method === "ai.replyAct")!.params.to).toEqual([yuki]);
  });

  it("Use marks the row used, the card goes, and its words are the reply's body", async () => {
    const c = await land({ "ai.replyAct": (p) => ({ ...row(), revision: 2, state: "used", ...(p.action === "restore" ? { state: "ready", revision: 3 } : {}) }) }, row());
    await c.go(null);
    expect(c.calls.find((x) => x.method === "ai.replyAct")!.params).toMatchObject({ action: "use", rowId: "row1", revision: 1, to: [yuki] });
    expect(c.card.state).toBeNull();
    const open = composer.current()!;
    expect(open.session.fields).toMatchObject({ mode: "reply", bodyText: "Sí, el jueves." });
    // taken back to nothing: the card comes back
    open.write.undo();
    await settle();
    expect(c.calls.at(-1)!.params).toMatchObject({ action: "restore", revision: 2 });
    expect(c.card.state).toMatchObject({ phase: "ready", row: { revision: 3 } });
  });

  it("a pill writes the reply with its answer, through the composer's Write; a second press meanwhile does nothing", async () => {
    const pills = row({ body: null, answers: [{ kind: "yes", label: "Signed" }, { kind: "no", label: "Not yet" }] });
    const c = await land({ "ai.replyAct": () => ({ ...pills, revision: 2, state: "used" }), "ai.compose": () => new Promise(() => {}) }, pills);
    const first = c.go({ kind: "yes", label: "Signed" });
    const second = c.go({ kind: "no", label: "Not yet" });
    await Promise.all([first, second]);
    expect(c.methods().filter((m) => m === "ai.replyAct")).toHaveLength(1);
    const asked = c.calls.find((x) => x.method === "ai.compose")!.params;
    expect(asked).toMatchObject({ kind: "reply", decision: { kind: "yes", label: "Signed" }, signature: "Luis", instruction: "" });
    expect(composer.current()!.write.writing).toBe(true);
    expect(composer.writing()).toBe(true);
    composer.current()!.write.stop();
  });

  it("a row that moved on says so, and the empty reply it opened goes", async () => {
    const c = await land({ "ai.replyAct": () => null }, row());
    await c.go(null);
    await settle();
    expect(c.stale()).toBe(1);
    expect(composer.current()).toBeNull();
  });

  it.each([{ toText: "someone@else.com" }, { sendAs: "studio@example.test" }])("changing %o while taking a prepared reply gives the card back", async (patch) => {
    let act!: (v: unknown) => void;
    const c = await land({ "ai.replyAct": (p) => (p.action === "use" ? new Promise((r) => (act = r)) : { ...row(), revision: 3, state: "ready" }) }, row());
    const going = c.go(null);
    await settle();
    const open = composer.current()!;
    open.session.edit(patch);
    act({ ...row(), revision: 2, state: "used" });
    await going;
    await settle();
    expect(open.session.fields).toMatchObject({ ...patch, bodyText: "" });
    expect(c.changed()).toBe(1);
    expect(c.calls.at(-1)!.params).toMatchObject({ action: "restore", revision: 2 });
    expect(c.card.state).toMatchObject({ phase: "ready", row: { revision: 3 } });
  });
});

describe("the answers under the last message (plan 462 §5)", () => {
  const ready = { phase: "ready" as const, row: row() };
  const free = { composing: false, closing: false, drafted: false };
  it("show a ready reply only, and never while drafting: the composer on it, a close still storing, a draft, drafts not read yet", () => {
    expect(answersShown(ready, free)).toBe(ready);
    expect(answersShown({ phase: "writing", text: "Sí" }, free)).toBeNull();
    expect(answersShown(null, free)).toBeNull();
    expect(answersShown(ready, { ...free, composing: true })).toBeNull();
    // Codex's code review, 9: a reply closed by hand is still being stored, then the drafts are read again
    expect(answersShown(ready, { ...free, closing: true })).toBeNull();
    expect(answersShown(ready, { ...free, drafted: null })).toBeNull();
    expect(answersShown(ready, { ...free, drafted: true })).toBeNull();
  });
});

describe("the answers come in once (plan 477 §4)", () => {
  const row = { phase: "ready", row: {} as never, arrived: true } as const;
  const steps = (...shows: [ReplyShown, boolean][]) => {
    let was: ReplyArrival = null;
    return shows.map(([shown, inFront]) => {
      was = replyArrival(was, shown, inFront);
      return !!was?.arrives && was.reply === shown;
    });
  };
  it("an arrived reply's, while it stays shown", () => {
    expect(steps([null, true], [row, true], [row, true])).toEqual([false, true, true]);
  });
  it("not again after Reply hid them and an empty composer gave them back (Codex's code review, 3)", () => {
    expect(steps([row, true], [null, true], [row, true])).toEqual([true, false, false]);
  });
  it("not for one that came while the app was away (Codex's code review, 7), or one there as it opened", () => {
    expect(steps([row, false], [row, true])).toEqual([false, false]);
    expect(steps([{ phase: "ready", row: {} as never }, true])).toEqual([false]);
  });
});

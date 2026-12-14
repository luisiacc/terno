import type { Account, AskTaskHandoff, ThreadDetail } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { fakeEngine, settle } from "../test/fake-engine";
import { landAsk, type LandContext } from "./ask-land";
import { composer, draftOnConversation } from "./composer";

beforeAll(() => setLocale("en", en));

const me = { name: "Luis", email: "luis@acme.studio" };
const sam = { name: "Sam Estrein", email: "sam@acme.studio" };
const ana = { name: "Ana", email: "ana@acme.studio" };
const accounts = [{ id: 1, email: me.email }, { id: 2, email: "other@acme.studio" }] as Account[];
const message = (id: number, from: { name: string; email: string }, cc: { name: string; email: string }[] = []) => ({ id, accountId: 1, isSent: false, from, to: [me], cc, subject: "Lease", date: id, bodyText: "?", bodyState: "full", snippet: "", attachments: [] });
const thread = (messages = [message(3, sam), message(4, ana)]) => ({ thread: { id: 7, accountId: 1, subject: "Lease" }, messages }) as unknown as ThreadDetail;
const handoff = (over: Partial<AskTaskHandoff> = {}): AskTaskHandoff => ({ mode: "reply", accountId: 1, to: [sam], sourceMessageId: 3, threadId: 7, instruction: "say yes", sendAt: null, referenceMessageIds: [8], accounts: [1], ...over });

function setup(o: { views?: unknown; detail?: unknown; drafts?: unknown; offered?: boolean; compose?: () => unknown } = {}) {
  const e = fakeEngine({
    "ai.askSources": (p) => o.views ?? Object.fromEntries((p.messageIds as number[]).map((id) => [id, { state: "ok", threadId: 7 }])),
    "threads.get": () => (o.detail === undefined ? thread() : o.detail),
    "drafts.list": () => {
      if (o.drafts instanceof Error) throw o.drafts;
      if (typeof o.drafts === "function") return o.drafts();
      return o.drafts ?? [];
    },
    "ai.compose": () => (o.compose ? o.compose() : new Promise(() => {})),
    "drafts.save": () => ({ id: 9, generation: "g", revision: 1 }),
  });
  const c: LandContext = { rpc: e.rpc, accounts, now: () => ({ offered: o.offered ?? true, signature: null }), still: () => true };
  return { ...e, c };
}

afterEach(async () => {
  const open = composer.current();
  if (open) {
    open.write.stop();
    await composer.discard(open);
  }
});

describe("Ask's task in the phone's composer (plan 448 §3)", () => {
  it("a reply answers the message Ask pinned, from its account, and the writer keeps to the task's space and reference mail", async () => {
    const s = setup();
    expect(await landAsk(handoff(), s.c)).toEqual({ kind: "opened" });
    const open = composer.current()!;
    // the pinned message (Sam's), not the thread's newest (Ana's)
    expect(open.session.fields).toMatchObject({ accountId: 1, mode: "reply", inReplyToMessageId: 3, toText: "Sam Estrein <sam@acme.studio>" });
    expect(open).toMatchObject({ within: [1], problem: null, asked: null });
    expect(s.calls.find((c) => c.method === "ai.compose")!.params).toMatchObject({ answeringMessageId: 3, accounts: [1], sourceMessageIds: [8], instruction: "say yes" });
  });

  it("the email gone (or in Spam or Trash), or not in its conversation now, opens nothing and says so", async () => {
    expect(await landAsk(handoff(), setup({ views: { 3: { state: "trash", threadId: 7 } } }).c)).toEqual({ kind: "said", text: "That conversation is no longer here, so nothing was set." });
    expect(await landAsk(handoff(), setup({ detail: thread([message(4, ana)]) }).c)).toMatchObject({ kind: "said", text: "That conversation is no longer here, so nothing was set." });
    expect(await landAsk(handoff(), setup({ detail: null }).c)).toMatchObject({ kind: "said" });
    expect(composer.current()).toBeNull();
  });

  it("a new message is from that account or nothing, to the people Ask resolved, with the time asked", async () => {
    const s = setup();
    const sendAt = { at: Date.now() + 3_600_000, exact: true };
    expect(await landAsk(handoff({ mode: "new", sourceMessageId: null, threadId: null, accountId: 2, accounts: null, sendAt }), s.c)).toEqual({ kind: "opened" });
    expect(composer.current()!.session.fields).toMatchObject({ mode: "new", accountId: 2, toText: "Sam Estrein <sam@acme.studio>" });
    expect(composer.current()!.asked).toEqual(sendAt);
    // nothing was looked up: a new message has no email of its own
    expect(s.methods()).not.toContain("ai.askSources");
    await composer.discard(composer.current()!);
    expect(await landAsk(handoff({ mode: "new", sourceMessageId: null, threadId: null, accountId: 99 }), setup().c)).toEqual({ kind: "said", text: "That account is no longer connected." });
  });

  it("a forward goes to the people Ask resolved and answers the message it forwards", async () => {
    const s = setup();
    await landAsk(handoff({ mode: "forward", to: [ana], sourceMessageId: 3 }), s.c);
    expect(composer.current()!.session.fields).toMatchObject({ mode: "forward", forwardOfMessageId: 3, toText: "Ana <ana@acme.studio>" });
    expect(s.calls.find((c) => c.method === "ai.compose")!.params).toMatchObject({ kind: "new", answeringMessageId: 3 });
  });

  it("a draft the conversation already has is left as it is and offered; a drafts list that can't be read opens nothing", async () => {
    const existing = { id: 5, threadId: null, inReplyToMessageId: 4, forwardOfMessageId: null } as never;
    expect(await landAsk(handoff(), setup({ drafts: [existing] }).c)).toEqual({ kind: "exists", draft: existing });
    expect(composer.current()).toBeNull();
    expect(await landAsk(handoff(), setup({ drafts: new Error("x") }).c)).toEqual({ kind: "said", text: "I couldn’t finish the draft. Your words are kept. Try again." });
    expect(draftOnConversation([{ id: 1, threadId: 7 } as never], 7, [])).toMatchObject({ id: 1 });
    expect(draftOnConversation([{ id: 1, threadId: 8, replyContext: { sourceId: 3 } } as never], 7, [3])).toMatchObject({ id: 1 });
    expect(draftOnConversation([{ id: 1, threadId: 8 } as never], 7, [3])).toBeNull();
  });

  it("a reply whose email sends replies elsewhere opens with nothing written, and says who it goes to", async () => {
    const s = setup({ detail: thread([{ ...message(3, sam), replyTo: [ana] }]) });
    expect(await landAsk(handoff(), s.c)).toEqual({ kind: "opened" });
    expect(composer.current()!.problem).toMatch(/^Replies to this email go to Ana <ana@acme\.studio>/);
    expect(s.methods()).not.toContain("ai.compose");
  });

  it("no instruction, or the writing off for that account: the composer only opens, filled", async () => {
    const a = setup();
    await landAsk(handoff({ instruction: "  " }), a.c);
    expect(composer.current()!.problem).toBeNull();
    expect(a.methods()).not.toContain("ai.compose");
    await composer.discard(composer.current()!);
    const b = setup({ offered: false });
    await landAsk(handoff(), b.c);
    expect(composer.current()!.problem).toBe("I couldn’t finish the draft. Your words are kept. Try again.");
    expect(b.methods()).not.toContain("ai.compose");
  });

  it("a composer the user has open is never replaced; a page let go meanwhile opens nothing", async () => {
    const s = setup();
    await composer.open(s.rpc, { kind: "new" }, accounts);
    const mine = composer.current();
    expect(await landAsk(handoff(), s.c)).toEqual({ kind: "left" });
    expect(composer.current()).toBe(mine);
    await composer.discard(mine!);
    expect(await landAsk(handoff(), { ...s.c, still: () => false })).toEqual({ kind: "left" });
    expect(composer.current()).toBeNull();
  });
});

describe("Codex's code review of plan 448", () => {
  const NOW = { offered: true, signature: null };

  it("2: a page left while the drafts were read (New Question, another mailbox) opens nothing", async () => {
    let live = true;
    const s = setup({
      drafts: () => {
        live = false;
        return [];
      },
    });
    expect(await landAsk(handoff(), { ...s.c, still: () => live })).toEqual({ kind: "left" });
    expect(composer.current()).toBeNull();
  });

  it("4: a task's draft opened with nothing to write still keeps to its space and reference mail when Write with AI is used", async () => {
    const s = setup();
    await landAsk(handoff({ instruction: "" }), s.c);
    composer.current()!.write.write({ said: "shorter", tone: null }, NOW);
    expect(s.calls.find((c) => c.method === "ai.compose")!.params).toMatchObject({ accounts: [1], sourceMessageIds: [8] });
  });

  it("5: Try Again of the task's words checks the reply's people again: sent to others too, it says so and asks nothing", async () => {
    const s = setup({ compose: () => Promise.reject({ code: "INTERNAL" }) });
    await landAsk(handoff(), s.c);
    await settle();
    const open = composer.current()!;
    expect(open.write.state.phase).toBe("failed");
    open.session.edit({ ccText: "Ana <ana@acme.studio>" });
    expect(open.write.retry(NOW)).toBe(false);
    expect(open.write.state.problem).toMatch(/^Replies to this email go to .*Ana/);
    expect(s.methods().filter((m) => m === "ai.compose")).toHaveLength(1);
    open.session.edit({ ccText: "" });
    expect(open.write.retry(NOW)).toBe(true);
    expect(s.methods().filter((m) => m === "ai.compose")).toHaveLength(2);
  });

  it("6: a forward of an email still downloading opens nothing and says so", async () => {
    const s = setup({ detail: thread([{ ...message(3, sam), bodyState: "partial" }, message(4, ana)]) });
    expect(await landAsk(handoff({ mode: "forward", to: [ana] }), s.c)).toEqual({ kind: "said", text: "That email is still downloading, so nothing was forwarded. Open it, then ask again." });
    expect(composer.current()).toBeNull();
  });

  it("8: a composer opened and closed while the drafts were read: they're read again, and a draft it left is offered", async () => {
    const other = fakeEngine({ "drafts.save": () => ({ id: 6, generation: "g", revision: 1 }) });
    const left = { id: 6, threadId: 7, inReplyToMessageId: 3, forwardOfMessageId: null } as never;
    let reads = 0;
    const s = setup({
      drafts: async () => {
        if (++reads > 1) return [left];
        await composer.open(other.rpc, { kind: "new" }, accounts);
        await composer.discard(composer.current()!);
        return [];
      },
    });
    expect(await landAsk(handoff(), s.c)).toEqual({ kind: "exists", draft: left });
    expect(reads).toBe(2);
    expect(composer.current()).toBeNull();
  });
});

/**
 * Plan 34 §3.4: who a reply and a reply-all go to, whatever other clients
 * wrote in the headers. Table-driven; each row a message (or a thread) and
 * the To and Cc Terno fills in.
 */
import type { Account, Address, MessageDetail, ThreadDetail } from "@terno/core";
import { describe, expect, it } from "vitest";
import { answered, autoRecipients, identitiesIn, quoteFor, reachesSeveral, replyAllAdds, replyFields, replyName } from "./compose-fields";

const A = (name: string, email: string): Address => ({ name, email });
const me = A("Luis", "luis@acme.studio");
const ana = A("Ana", "ana@x.com");
const bob = A("Bob", "bob@y.com");
const cara = A("Cara", "cara@z.com");

let id = 1;
const m = (o: Partial<MessageDetail>): MessageDetail => ({ id: id++, threadId: 1, accountId: 1, from: ana, replyTo: [], to: [me], cc: [], subject: "s", date: id, snippet: "", bodyText: `body ${id}`, bodyHtml: null, bodyState: "full", isRead: true, isStarred: false, isSent: false, hasAttachments: false, rfcMessageId: null, references: [], listId: null, attachments: [], ...o });
const thread = (...messages: MessageDetail[]): ThreadDetail => ({ thread: { id: 1, subject: "s" }, messages }) as unknown as ThreadDetail;
const emails = (list: Address[]) => list.map((a) => a.email);

describe("Reply all is offered only when it reaches someone Reply doesn't", () => {
  it.each<[string, MessageDetail[], boolean]>([
    ["one other person", [m({ from: ana, to: [me] })], false],
    ["the same person twice, and me in Cc", [m({ from: ana, to: [me, ana], cc: [me] })], false],
    ["someone else in To", [m({ from: ana, to: [me, bob] })], true],
    ["someone else in Cc", [m({ from: ana, to: [me], cc: [cara] })], true],
    ["my own message to one person", [m({ from: me, isSent: true, to: [bob] })], false],
    // plan 173 (Codex review): Reply already answers both, so Reply all adds no one
    ["my own message to two", [m({ from: me, isSent: true, to: [bob, cara] })], false],
    ["my own message to two, someone else in Cc", [m({ from: me, isSent: true, to: [bob, cara], cc: [ana] })], true],
    ["several Reply-To addresses and no one else", [m({ from: ana, replyTo: [bob, cara], to: [me] })], false],
    ["a Reply-To that is only me, someone else in Cc", [m({ from: ana, replyTo: [me], cc: [bob] })], true],
  ])("%s", (_, messages, offered) => {
    expect(reachesSeveral(thread(...messages), me.email)).toBe(offered);
  });
});

describe("reply and reply-all recipients", () => {
  it.each<[string, MessageDetail[], { to: string[]; cc: string[] }]>([
    ["ordinary: the sender; the others in Cc, never me", [m({ from: ana, to: [me, bob], cc: [cara] })], { to: ["ana@x.com"], cc: ["bob@y.com", "cara@z.com"] }],
    ["the user's mangled Cc: both people, cleanly", [m({ cc: [A("_David_Sucre_L.?= <david@sucre.net> , Luis Alberto Medina", "lmedina@sucre.net")] })], { to: ["ana@x.com"], cc: ["david@sucre.net", "lmedina@sucre.net"] }],
    ["me in any case, with a +tag, in Cc", [m({ to: [A("", "LUIS@ACME.STUDIO")], cc: [A("", "luis+news@acme.studio"), bob] })], { to: ["ana@x.com"], cc: ["bob@y.com"] }],
    ["duplicates across and within To and Cc", [m({ to: [me, bob, A("BOB", "Bob@Y.com")], cc: [bob, A("", "ana@x.com")] })], { to: ["ana@x.com"], cc: ["bob@y.com"] }],
    ["Reply-To: the list, not the author", [m({ from: ana, replyTo: [A("Team", "team@lists.x.com")], to: [A("Team", "team@lists.x.com")], cc: [bob] })], { to: ["team@lists.x.com"], cc: ["bob@y.com"] }],
    ["several Reply-To addresses", [m({ replyTo: [bob, cara] })], { to: ["bob@y.com", "cara@z.com"], cc: [] }],
    ["a Reply-To that is only me: To left empty (plan 27), the others in Cc", [m({ replyTo: [me], cc: [bob] })], { to: [], cc: ["bob@y.com"] }],
    ["my own message: its To again, its Cc in Cc, not me", [m({ from: me, isSent: true, to: [bob], cc: [cara, me] })], { to: ["bob@y.com"], cc: ["cara@z.com"] }],
    ["the newest is mine: the one before it is answered", [m({ from: ana, to: [me], cc: [bob] }), m({ from: me, isSent: true, to: [ana] })], { to: ["ana@x.com"], cc: ["bob@y.com"] }],
    ["an alias of mine (a sent From in the thread) that isn't marked sent on this one", [m({ from: A("Luis", "luis@personal.dev"), isSent: true, to: [ana] }), m({ from: ana, to: [A("", "luis@personal.dev"), cara] }), m({ from: A("Luis", "luis@personal.dev"), to: [ana, cara] })], { to: ["ana@x.com"], cc: ["cara@z.com"] }],
    ["answering a note to myself: to me", [m({ from: me, isSent: true, to: [me] })], { to: ["luis@acme.studio"], cc: [] }],
    ["an address that can't be repaired stays (shown invalid)", [m({ cc: [A("", "foo bar")] })], { to: ["ana@x.com"], cc: ["foo bar"] }],
    ["a no-reply sender is kept (the chip says so)", [m({ from: A("Shop", "no-reply@shop.com") })], { to: ["no-reply@shop.com"], cc: [] }],
  ])("%s", (_, messages, expected) => {
    const detail = thread(...messages);
    const all = autoRecipients("replyAll", detail, [me.email]);
    expect({ to: emails(all.to), cc: emails(all.cc) }).toEqual(expected);
    // a reply is the same To and no Cc
    const one = autoRecipients("reply", detail, [me.email]);
    expect({ to: emails(one.to), cc: one.cc }).toEqual({ to: expected.to, cc: [] });
  });

  it("every account's address is mine, Gmail's dotted spellings too", () => {
    const detail = thread(m({ to: [A("", "l.u.i.s@gmail.com"), bob], cc: [A("", "work@acme.studio")] }));
    expect(emails(autoRecipients("replyAll", detail, ["luis@googlemail.com", "work@acme.studio"]).cc)).toEqual(["bob@y.com"]);
  });

  it("forward: nobody", () => {
    expect(autoRecipients("forward", thread(m({})), [me.email])).toEqual({ to: [], cc: [] });
  });

  it("hundreds of recipients: all of them, once, fast", () => {
    const many = Array.from({ length: 1000 }, (_, i) => A(`P ${i}`, `p${i}@x.com`));
    const detail = thread(m({ to: [me, ...many], cc: [...many].reverse() }));
    const started = performance.now();
    const r = autoRecipients("replyAll", detail, [me.email]);
    expect(performance.now() - started).toBeLessThan(100);
    expect(r.cc).toHaveLength(1000);
  });

  it("the recipients, the quote, the threading and the reply bar answer the same message (Codex review 4)", () => {
    const alias = A("Luis", "luis@personal.dev");
    const detail = thread(m({ from: alias, isSent: true, to: [ana] }), m({ from: bob, to: [alias] }), m({ from: alias, to: [bob], bodyText: "mine, from the alias" }));
    const mine = identitiesIn(detail, [me.email]);
    expect(answered(detail, mine).from).toEqual(bob);
    expect(quoteFor("reply", detail, mine)).toContain("Bob");
    const fields = replyFields("reply", detail, { id: 1, email: me.email } as Account);
    expect(fields.toText).toBe("Bob <bob@y.com>");
    expect(fields.inReplyToMessageId).toBe(detail.messages[1]!.id);
    expect(replyName(detail, [me.email])).toBe("Bob");
  });

  it("Reply names everyone it goes to, and no one when To is left empty (plan 173)", () => {
    expect(replyName(thread(m({ replyTo: [A("Bob Wu", "bob@y.com"), cara] })), [me.email])).toBe("Bob and Cara");
    expect(replyName(thread(m({ replyTo: [me], cc: [bob] })), [me.email])).toBe("");
  });

  it("Bcc never goes anywhere", () => {
    const detail = thread(m({ from: me, isSent: true, to: [bob] }));
    (detail.messages[0] as unknown as { bcc: Address[] }).bcc = [cara];
    const r = autoRecipients("replyAll", detail, [me.email]);
    expect([...emails(r.to), ...emails(r.cc)]).not.toContain("cara@z.com");
  });
});

describe("plan 353: who Add … to Cc would add to a reply", () => {
  const draft = (o: Partial<Parameters<typeof replyAllAdds>[0]> = {}) => ({ mode: "reply" as const, toText: "Ana <ana@x.com>", ccText: "", bccText: "", inReplyToMessageId: null, ...o });

  it("nobody when Reply already reaches everyone", () => {
    expect(replyAllAdds(draft(), thread(m({ from: ana, to: [me] })), [me.email])).toEqual([]);
  });

  it("the others on the message, never me", () => {
    expect(emails(replyAllAdds(draft(), thread(m({ from: ana, to: [me, bob], cc: [cara] })), [me.email]))).toEqual(["bob@y.com", "cara@z.com"]);
  });

  it("not anyone already on the draft, in any field, typed by hand in any case", () => {
    const t = thread(m({ from: ana, to: [me, bob], cc: [cara] }));
    expect(emails(replyAllAdds(draft({ ccText: "BOB@y.com" }), t, [me.email]))).toEqual(["cara@z.com"]);
    expect(replyAllAdds(draft({ ccText: "bob@y.com", bccText: "cara@z.com" }), t, [me.email])).toEqual([]);
  });

  it("answers the message the reply answers, not the newest", () => {
    const first = m({ from: ana, to: [me, bob] });
    const later = m({ from: ana, to: [me], cc: [cara] });
    expect(emails(replyAllAdds(draft({ inReplyToMessageId: first.id }), thread(first, later), [me.email]))).toEqual(["bob@y.com"]);
  });

  it("never Reply's own To: taken out of To by hand, they stay out", () => {
    expect(emails(replyAllAdds(draft({ toText: "" }), thread(m({ from: ana, to: [me, bob] })), [me.email]))).toEqual(["bob@y.com"]);
  });

  it("nobody when the message the reply answers is gone from the conversation", () => {
    expect(replyAllAdds(draft({ inReplyToMessageId: 99_999 }), thread(m({ from: ana, to: [me, bob] })), [me.email])).toEqual([]);
  });

  it("never another of my accounts, nor an alias seen only in a later message of mine", () => {
    const alias = A("Luis", "luis@alias.dev");
    const first = m({ from: ana, to: [me], cc: [A("Luis", "luis@other.dev"), alias, bob] });
    const mine = m({ from: alias, isSent: true, to: [ana] });
    expect(emails(replyAllAdds(draft({ inReplyToMessageId: first.id }), thread(first, mine), [me.email, "luis@other.dev"]))).toEqual(["bob@y.com"]);
  });

  it.each<[string, MessageDetail, string, string[]]>([
    ["two Reply-To addresses, no one else: Reply has them both", m({ from: ana, replyTo: [bob, cara], to: [me] }), "Bob <bob@y.com>, Cara <cara@z.com>", []],
    ["a Reply-To that is only me: the others", m({ from: ana, replyTo: [me], to: [me, bob] }), "", ["bob@y.com"]],
    ["my own message: its To is Reply's, its Cc the others", m({ from: me, isSent: true, to: [bob], cc: [cara] }), "Bob <bob@y.com>", ["cara@z.com"]],
  ])("%s", (_, message, toText, cc) => {
    expect(emails(replyAllAdds(draft({ toText }), thread(message), [me.email]))).toEqual(cc);
  });

  it("nothing for a Reply all or a forward", () => {
    const t = thread(m({ from: ana, to: [me, bob] }));
    expect(replyAllAdds(draft({ mode: "replyAll" }), t, [me.email])).toEqual([]);
    expect(replyAllAdds(draft({ mode: "forward" }), t, [me.email])).toEqual([]);
  });
});

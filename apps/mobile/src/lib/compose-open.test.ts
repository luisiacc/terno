import type { Account, ThreadDetail } from "@terno/core";
import type { Draft } from "@terno/core/rpc";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { composeStart, fromChoices, newMessageAccount, offersReplyAll } from "./compose-open";

const yuki = { name: "Yuki", email: "yuki@acme.studio" };
const me = { name: "Luis", email: "luis@acme.studio" };
const detail = (cc: { name: string; email: string }[] = []) =>
  ({
    thread: { id: 7, accountId: 2, subject: "Propuesta" },
    messages: [{ id: 3, accountId: 2, isSent: false, from: yuki, to: [me], cc, subject: "Propuesta", date: 1, bodyText: "¿El jueves?", snippet: "", attachments: [] }],
  }) as unknown as ThreadDetail;
const accounts = [{ id: 1, email: "other@acme.studio", unified: false }, { id: 2, email: me.email }] as Account[];

describe("what opens the phone's composer (plan 397 §4)", () => {
  beforeAll(() => setLocale("en", en));

  it("a new message is from the account asked for, else the first the Inbox shows", () => {
    expect(newMessageAccount(accounts, 1)?.id).toBe(1);
    expect(newMessageAccount(accounts)?.id).toBe(2);
    expect(newMessageAccount(accounts, 99)?.id).toBe(2);
    expect(newMessageAccount([])).toBeNull();
    expect(composeStart({ kind: "new" }, [])).toBeNull();
  });

  it("in a space, a new message is from its accounts and its From offers only them; a reply or draft keeps its own (plan 382, Astra's review, 7)", () => {
    const three = [...accounts, { id: 3, email: "third@acme.studio" }] as Account[];
    // asked for an account outside the space (a person's newest conversation): the space's first in the Inbox instead
    expect(composeStart({ kind: "new", accountId: 2 }, three, [1, 3])!.fields.accountId).toBe(3);
    expect(composeStart({ kind: "new", accountId: 1 }, three, [1, 3])!.fields.accountId).toBe(1);
    expect(composeStart({ kind: "new", accountId: 2 }, three)!.fields.accountId).toBe(2);
    expect(composeStart({ kind: "new" }, three, [3])).toMatchObject({ within: [3] });
    expect(fromChoices(three, [1, 3], 1).map((a) => a.id)).toEqual([1, 3]);
    // a reply from an account outside it keeps that account among the choices
    expect(fromChoices(three, [1, 3], 2).map((a) => a.id)).toEqual([1, 2, 3]);
    expect(fromChoices(three, null, 1).map((a) => a.id)).toEqual([1, 2, 3]);
    expect(composeStart({ kind: "reply", detail: detail() }, three, [1, 3])!.fields.accountId).toBe(2);
  });

  it("a link's address, subject and body fill a new message", () => {
    const s = composeStart({ kind: "new", to: "ana@example.com", subject: "Hola", body: "x" }, accounts)!;
    expect(s.stored).toBeNull();
    expect(s.fields).toMatchObject({ accountId: 2, mode: "new", toText: "ana@example.com", subject: "Hola", subjectEdited: true, bodyText: "x" });
  });

  it("a reply is from the conversation's account, to its sender, the quote kept apart", () => {
    const s = composeStart({ kind: "reply", detail: detail() }, accounts)!;
    expect(s.fields).toMatchObject({ accountId: 2, mode: "reply", threadId: 7, toText: "Yuki <yuki@acme.studio>", subject: "Re: Propuesta", bodyText: "", includeQuote: true, inReplyToMessageId: 3 });
    expect(s.fields.quotedText).toContain("> ¿El jueves?");
    expect(composeStart({ kind: "forward", detail: detail() }, accounts)!.fields).toMatchObject({ mode: "forward", toText: "", subject: "Fwd: Propuesta", forwardOfMessageId: 3 });
    // Astra's step 4 review, 7: a forward says which files can't go with it (no bytes on this phone)
    const withFiles = detail();
    (withFiles.messages[0] as { attachments: unknown[] }).attachments = [
      { id: 1, assetId: "a1", filename: "here.pdf", mime: "application/pdf", size: 10 },
      { id: 2, filename: "away.pdf", mime: "application/pdf", size: 10 },
    ];
    const fwd = composeStart({ kind: "forward", detail: withFiles }, accounts)!;
    expect(fwd.fields.attachments?.map((a) => a.filename)).toEqual(["here.pdf"]);
    expect(fwd.missing).toEqual(["away.pdf"]);
    // its account gone: nothing to answer from
    expect(composeStart({ kind: "reply", detail: detail() }, [accounts[0]!])).toBeNull();
  });

  it("Ask's task (plan 448): a strict From is that account or nothing; a pinned message is the one answered, or nothing opens", () => {
    // strict: the account it named, never the Inbox's first in its place, and only inside the space
    expect(composeStart({ kind: "new", accountId: 1, strict: true }, accounts)!.fields.accountId).toBe(1);
    expect(composeStart({ kind: "new", accountId: 99, strict: true }, accounts)).toBeNull();
    expect(composeStart({ kind: "new", accountId: 1, strict: true }, accounts, [2])).toBeNull();
    // two messages: the pinned (older) one is what the reply answers, to its sender
    const ana = { name: "Ana", email: "ana@acme.studio" };
    const two = detail();
    two.messages.push({ id: 4, accountId: 2, isSent: false, from: ana, to: [me], cc: [], subject: "Propuesta", date: 2, bodyText: "Yo también", snippet: "", attachments: [] } as never);
    expect(composeStart({ kind: "reply", detail: two }, accounts)!.fields).toMatchObject({ inReplyToMessageId: 4, toText: "Ana <ana@acme.studio>" });
    expect(composeStart({ kind: "reply", detail: two, sourceId: 3 }, accounts)!.fields).toMatchObject({ inReplyToMessageId: 3, toText: "Yuki <yuki@acme.studio>" });
    expect(composeStart({ kind: "forward", detail: two, sourceId: 3 }, accounts)!.fields).toMatchObject({ forwardOfMessageId: 3 });
    // a pinned message the thread doesn't have: never the newest in its place (Codex 3)
    expect(composeStart({ kind: "reply", detail: two, sourceId: 99 }, accounts)).toBeNull();
  });

  it("Reply all only when it reaches someone Reply doesn't", () => {
    expect(offersReplyAll(detail(), accounts)).toBe(false);
    expect(offersReplyAll(detail([{ name: "Ana", email: "ana@acme.studio" }]), accounts)).toBe(true);
  });

  it("a stored draft opens as it was kept", () => {
    const draft = { id: 4, generation: "g", revision: 2, accountId: 1, threadId: null, mode: "new", to: [{ name: "", email: "a@b.co" }], cc: [], bcc: [], subject: "S", bodyText: "B", bodyHtml: "", quotedText: "", includeQuote: false, inReplyToMessageId: null, forwardOfMessageId: null, uiState: "open", updatedAt: 1 } as unknown as Draft;
    const s = composeStart({ kind: "draft", draft }, accounts)!;
    expect(s.stored).toBe(draft);
    expect(s.fields).toMatchObject({ accountId: 1, toText: "a@b.co", subject: "S", bodyText: "B" });
  });
});

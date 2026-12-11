import { expect, it } from "vitest";
import { NO_AUTO, type DraftFields } from "./draft-fields";
import { insertSnippet, snippetValues } from "./snippet-fill";

const draft = (o: Partial<DraftFields> = {}): DraftFields => ({
  accountId: 1,
  threadId: null,
  mode: "new",
  toText: "",
  ccText: "",
  bccText: "",
  auto: NO_AUTO,
  subject: "",
  subjectEdited: false,
  bodyText: "",
  bodyHtml: "",
  quotedText: "",
  includeQuote: false,
  inReplyToMessageId: null,
  forwardOfMessageId: null,
  uiState: "open",
  ...o,
});
const me = { senderName: "Luis Acosta", displayName: "" };
const intro = { bodyText: "Hi {first_name}, I'm {my_first_name}.", subject: "Intro for {first_name}", to: "", cc: "", bcc: "" };

it("fills the variables from the first To recipient and the sending account", () => {
  expect(snippetValues("Marta Ruiz <marta@x.test>, b@x.test", me)).toMatchObject({ first_name: "Marta", last_name: "Ruiz", email: "marta@x.test", my_first_name: "Luis", my_name: "Luis Acosta" });
});

it("puts the filled text at the caret (over a selection), the caret after it", () => {
  const d = draft({ toText: "Marta Ruiz <marta@x.test>", bodyText: "Dear all\n\nThanks" });
  const out = insertSnippet(d, intro, { start: 10, end: 10 }, me);
  expect(out.patch.bodyText).toBe("Dear all\n\nHi Marta, I'm Luis.Thanks");
  expect(out.caret).toBe(10 + "Hi Marta, I'm Luis.".length);
  const over = insertSnippet(d, intro, { start: 10, end: 16 }, me);
  expect(over.patch.bodyText).toBe("Dear all\n\nHi Marta, I'm Luis.");
});

it("fills recipients and the subject only where they're empty, never a reply's subject", () => {
  const withFields = { ...intro, to: "Marta Ruiz <marta@x.test>", cc: "boss@x.test" };
  const fresh = insertSnippet(draft(), withFields, { start: 0, end: 0 }, me);
  expect(fresh.patch).toMatchObject({ toText: "Marta Ruiz <marta@x.test>", ccText: "boss@x.test", subject: "Intro for Marta", subjectEdited: true });
  expect(fresh.patch.auto).toEqual({ to: ["marta@x.test"], cc: ["boss@x.test"], bcc: [] });
  expect(fresh.filledFields).toBe(true);
  expect(fresh.filledCopies).toBe(true);
  expect(insertSnippet(draft(), { ...intro, bcc: "log@x.test" }, { start: 0, end: 0 }, me).filledCopies).toBe(true);
  // Cc the draft already has isn't filled: nothing new to show
  expect(insertSnippet(draft({ ccText: "me@x.test" }), withFields, { start: 0, end: 0 }, me).filledCopies).toBe(false);
  expect(insertSnippet(draft(), { ...intro, to: "marta@x.test" }, { start: 0, end: 0 }, me).filledCopies).toBe(false);
  const reply = insertSnippet(draft({ mode: "reply", toText: "ana@x.test", subject: "Re: Lease", subjectEdited: false }), withFields, { start: 0, end: 0 }, me);
  expect(reply.patch.toText).toBeUndefined();
  expect(reply.patch.subject).toBeUndefined();
  expect(reply.filledFields).toBe(true);
  // a subject typed and cleared again stays the user's
  expect(insertSnippet(draft({ subjectEdited: true }), intro, { start: 0, end: 0 }, me).patch.subject).toBeUndefined();
});

it("Undo takes back only what still holds what the snippet put there", () => {
  const d = draft({ bodyText: "Hello" });
  const out = insertSnippet(d, { ...intro, to: "marta@x.test" }, { start: 5, end: 5 }, me);
  const after = { ...d, ...out.patch } as DraftFields;
  expect(out.undo(after)).toEqual({ toText: "", auto: { to: [], cc: [], bcc: [] }, subject: "", subjectEdited: false, bodyText: "Hello" });
  // typed since: the text and the changed To stay
  const typed = { ...after, bodyText: `${after.bodyText}!`, toText: "other@x.test" };
  expect(out.undo(typed)).toEqual({ subject: "", subjectEdited: false });
  expect(out.undo({ ...typed, subject: "Mine" })).toBeNull();
});

it("drops an HTML body the plain text replaces, and its Undo puts it back", () => {
  const d = draft({ bodyText: "a", bodyHtml: "<div><b>a</b></div>" });
  const out = insertSnippet(d, intro, { start: 1, end: 1 }, me);
  expect(out.patch.bodyHtml).toBe("");
  expect(out.undo({ ...d, ...out.patch } as DraftFields)).toMatchObject({ bodyText: "a", bodyHtml: "<div><b>a</b></div>" });
});

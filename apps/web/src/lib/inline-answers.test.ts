// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { answersInside, keepAnswers, quotedText, repliedTo } from "./inline-answers";
import { splitTextQuote } from "@terno/client/quote";
import { withoutTrailingQuote } from "@terno/reader/quote-html";

// plan 394: made-up text, in the shapes our own audit found
const ORIGINAL_TEXT = [
  "Hi Luis,",
  "",
  "A few questions before Friday's review.",
  "Can you send the signed contract by Wednesday?",
  "Is the budget still forty thousand for the second phase?",
  "Who from your team joins the call?",
  "",
  "Thanks,",
  "Ana Ruiz",
  "Acme Studio · https://acme.example",
].join("\n");
const original = { bodyHtml: null, bodyText: ORIGINAL_TEXT };
const htmlOriginal = { bodyHtml: `<div><p>Hi Luis,</p><p>A few questions before Friday's review.</p><p>Can you send the signed contract by Wednesday?</p><p>Is the budget still forty thousand for the second phase?</p><p>Who from your team joins the call?</p><p>Thanks,<br>Ana Ruiz<br>Acme Studio · <a href="https://acme.example">acme.example</a></p></div>`, bodyText: null };

/** The header over the earlier mail, as the classic layout draws it. */
const header = `<div style="border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0cm 0cm 0cm"><p class="MsoNormal"><b>From:</b> Ana Ruiz &lt;ana@acme.example&gt;<br><b>Sent:</b> Monday, November 3, 2026 10:02 AM<br><b>To:</b> Luis &lt;luis@example.com&gt;; Marta &lt;marta@example.com&gt;;<br>Jorge &lt;jorge@example.com&gt;<br><b>Subject:</b> Review</p></div>`;
const line = (text: string, colour = "") => `<p class="MsoNormal"${colour ? ` style="color:${colour}"` : ""}>${text}</p>`;
const quoted = (answers: Record<number, string>) =>
  ["Hi Luis,", "A few questions before Friday's review.", "Can you send the signed contract by Wednesday?", "Is the budget still forty thousand for the second phase?", "Who from your team joins the call?", "Thanks,", "Ana Ruiz", "Acme Studio · https://acme.example"]
    .map((text, i) => line(text) + (answers[i] ? line(answers[i]!, "#C00000") : ""))
    .join("");

describe("answers written inside quoted history (plan 394)", () => {
  it("an inline-answered reply under the From / Sent / Subject header is kept whole when the mail it quotes is held", () => {
    const html = `${line("Answers below in red.")}${header}${quoted({ 2: "Sent this morning, see attached.", 3: "Yes.", 4: "Marta and Jorge." })}`;
    expect(withoutTrailingQuote(html, keepAnswers(original))).toBeNull();
    expect(withoutTrailingQuote(html, keepAnswers(htmlOriginal))).toBeNull();
    // without it, history folds as before (plan 318)
    expect(withoutTrailingQuote(html)).not.toContain("Sent this morning");
    expect(withoutTrailingQuote(html, keepAnswers(null))).not.toContain("Sent this morning");
  });

  it("a short answer between two of the original's lines is enough", () => {
    const html = `${line("See below.")}${header}${quoted({ 3: "Yes." })}`;
    expect(withoutTrailingQuote(html, keepAnswers(original))).toBeNull();
  });

  it("under the reply marker too", () => {
    const html = `<div>See my answers below.</div><hr id="stopSpelling"><div id="divRplyFwdMsg"><b>From:</b> Ana Ruiz<br><b>Sent:</b> Monday<br><b>Subject:</b> Review</div><div>${quoted({ 2: "Sent this morning, see attached." })}</div>`;
    expect(withoutTrailingQuote(html, keepAnswers(original))).toBeNull();
    expect(withoutTrailingQuote(html)).not.toContain("Sent this morning");
  });

  it("an ordinary reply over the mail it quotes still folds, the header's wrapped To line and the links in it too", () => {
    const html = `${line("Thanks, I'll send it Wednesday.")}${header}${quoted({})}`;
    const main = withoutTrailingQuote(html, keepAnswers(original));
    expect(main).toContain("I'll send it Wednesday");
    expect(main).not.toContain("forty thousand");
  });

  it("history that isn't the mail held (another branch of the conversation) folds as before", () => {
    const html = `${line("Agreed.")}${header}${line("Totally different words about lunch on the terrace and the parking.")}${line("Another paragraph nobody here wrote before, about the trip.")}`;
    expect(withoutTrailingQuote(html, keepAnswers(original))).not.toContain("terrace");
  });

  it("plain text: answers under the rule's header are kept, an ordinary reply folds", () => {
    const history = (answers: string) => `Answers inline.\n\n-----Original Message-----\nFrom: Ana Ruiz <ana@acme.example>\nSent: Monday, November 3, 2026 10:02 AM\nTo: Luis\nSubject: Review\n\nHi Luis,\n\nA few questions before Friday's review.\nCan you send the signed contract by Wednesday?\n${answers}Is the budget still forty thousand for the second phase?\nWho from your team joins the call?\n\nThanks,\nAna Ruiz`;
    const answered = history("[Luis] Sent this morning, see attached.\n");
    expect(splitTextQuote(answered, keepAnswers(original))).toEqual({ main: answered, quoted: "" });
    expect(splitTextQuote(answered).main).toBe("Answers inline.");
    expect(splitTextQuote(history(""), keepAnswers(original)).main).toBe("Answers inline.");
  });

  it("compares runs of words, whatever the spacing, case, accents or links", () => {
    expect(answersInside(["can you SEND the signed  contract", "by wednesday? <https://acme.example/x>"], ORIGINAL_TEXT)).toBe(false);
    expect(answersInside(["Can you send the signed contract by Wednesday?", "No, Friday at the earliest.", "Is the budget still forty thousand"], ORIGINAL_TEXT)).toBe(true);
    expect(answersInside(["anything"], null)).toBe(false);
  });

  it("the mail a reply quotes: the newest earlier one its references name, else the one before it", () => {
    const a = { id: 1, rfcMessageId: "a@x", references: [], bodyHtml: null, bodyText: "a" };
    const b = { id: 2, rfcMessageId: "b@x", references: ["a@x"], bodyHtml: null, bodyText: "b" };
    // References alone, oldest first (Codex code review): B, not A
    const c = { id: 3, rfcMessageId: "c@x", references: ["a@x", "b@x"], bodyHtml: null, bodyText: "c" };
    const d = { id: 4, rfcMessageId: "d@x", references: [], bodyHtml: null, bodyText: "d" };
    // In-Reply-To first, as the stores keep it: a reply to A written after B
    const e = { id: 5, rfcMessageId: "e@x", references: ["a@x"], bodyHtml: null, bodyText: "e" };
    const all = [a, b, c, d, e];
    expect(repliedTo(all, c)).toBe(b);
    expect(repliedTo(all, b)).toBe(a);
    expect(repliedTo(all, d)).toBe(c);
    expect(repliedTo(all, e)).toBe(a);
    expect(repliedTo(all, a)).toBeUndefined();
    // a parent dated after its reply by a sender's clock is still the parent (round 2)
    const late = { id: 6, rfcMessageId: "late@x", references: [], bodyHtml: null, bodyText: "late" };
    const early = { id: 7, rfcMessageId: "early@x", references: ["late@x"], bodyHtml: null, bodyText: "early" };
    expect(repliedTo([early, late], early)).toBe(late);
  });

  it("an answer on its question's line keeps the history; an address's brackets with no end read at once (round 2)", () => {
    expect(withoutTrailingQuote(`<p>Done.</p>${header}<p>Can you send the signed contract by Wednesday? <span style="color:#C00000">Yes, sent today.</span></p><p>Who from your team joins the call? <span>Marta.</span></p>`, keepAnswers(original))).toBeNull();
    expect(answersInside(["x y z"], "<" + "@".repeat(50_000))).toBe(false);
  });

  // Codex code review
  it("a short answer whose word is elsewhere in the original is still an answer", () => {
    const asked = "Do you approve the budget?\nReply with Yes or No.\nThanks,\nAna";
    expect(answersInside(["Do you approve the budget?", "Yes.", "Reply with Yes or No.", "Thanks,", "Ana"], asked)).toBe(true);
    expect(answersInside(["Do you approve the budget?", "Reply with Yes or No.", "Thanks,", "Ana"], asked)).toBe(false);
    // a line wrapped differently ends the one above it: not an answer
    expect(answersInside(["Do you approve the", "budget?", "Reply with Yes or No."], asked)).toBe(false);
  });

  it("text after a block is a line of its own, as drawn", () => {
    const html = '<p>Done.</p><div id="divRplyFwdMsg">From: Ana<br>Sent: Monday<br>Subject: Question</div>Can you deploy?<div>Yes.</div><p>Can you test?</p>';
    expect(withoutTrailingQuote(html, keepAnswers({ bodyHtml: null, bodyText: "Can you deploy?\nCan you test?" }))).toBeNull();
  });

  it("an attribution's fold leaves a picture on its line (Codex code review)", () => {
    const main = withoutTrailingQuote('<p>Thanks</p><div><img src="cid:sig" alt="sig"> On Monday, Ana wrote:</div><blockquote>Old news</blockquote>');
    expect(main).toContain("<img");
    expect(main).not.toContain("Old news");
    expect(main).not.toContain("wrote:");
  });

  it("a [cid: run with no end is read at once", () => {
    expect(answersInside(["x y z"], "[cid:".repeat(8000))).toBe(false);
  });

  it("reads an HTML original's text once, its blocks apart", () => {
    const m = { bodyHtml: "<table><tr><td>Name</td><td>Value</td></tr></table><style>p{}</style>", bodyText: null };
    expect(quotedText(m)?.replace(/\s+/g, " ").trim()).toBe("Name Value");
    expect(quotedText(m)).toBe(quotedText(m));
  });
});

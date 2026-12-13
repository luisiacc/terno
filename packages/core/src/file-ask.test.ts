import { describe, expect, it } from "vitest";
import { askedFileText, fileAskCandidates, pickSentFile, readFileAsk, type FileAsk, type SentFilePart, type SentFiles } from "./file-ask";

const ask = (text: string) => readFileAsk(text);

describe("readFileAsk (plan 434): what is never an ask", () => {
  it("leaves the sender's own sending alone, in English and Spanish", () => {
    for (const text of [
      "I'll send you the file tomorrow.",
      "I will resend it tomorrow.",
      "Let me resend the deck.",
      "We'll share the deck on Monday.",
      "I can send it again if you want.",
      "They sent the proposal last week.",
      "Thanks for sending the contract!",
      "Did you get the file I sent?",
      "I already sent it to Marta.",
      "Te envío el contrato mañana.",
      "Te lo reenvío ahora.",
      "Ya te mandé el presupuesto.",
      "Gracias por enviarlo.",
      "",
    ]) expect(ask(text), text).toBeNull();
  });
  it("a refusal, or the writer's own sending after a subordinator, is no ask (Codex code review)", () => {
    for (const text of [
      "Do not resend the proposal.",
      "Don't send the contract again, it's fine.",
      "No need to send the deck again.",
      "We will let you know before we send the proposal again.",
      "Thanks, I'll tell you once we resend the invoice.",
      "No me reenvíes el contrato, ya lo tengo.",
      // round 2
      "I told you I would resend the proposal.",
      "I don't think that you need to resend the proposal.",
    ]) expect(ask(text), text).toBeNull();
    // a negation before an earlier stop doesn't refuse what follows
    expect(ask("Don't worry, could you resend the proposal?")).toEqual({ words: ["proposal"], kinds: [] });
  });
  it("reads only what's written: an ask in the quoted history or under the signature doesn't count", () => {
    expect(askedFileText("Thanks, got it.\n\nOn Tue, 3 Mar 2026, Ana <ana@x.test> wrote:\n> Could you send me the proposal again?")).toBe("Thanks, got it.");
    expect(ask(askedFileText("Thanks, got it.\n\nOn Tue, 3 Mar 2026, Ana <ana@x.test> wrote:\n> Could you send me the proposal again?"))).toBeNull();
    expect(ask(askedFileText("Looks good.\n-- \nAna\nPlease resend the attachment if it bounces"))).toBeNull();
  });
});

describe("readFileAsk (plan 434): the asks", () => {
  it("finds them in English", () => {
    expect(ask("Hi Tom, could you send me the proposal again?")).toEqual({ words: ["proposal"], kinds: [] });
    expect(ask("Can you resend the W-9?")).toEqual({ words: ["w9"], kinds: [] });
    expect(ask("Can you send over the Q3 numbers when you get a chance")).toEqual({ words: ["q3", "numbers"], kinds: [] });
    expect(ask("Could you share the agenda for the offsite?")).toEqual({ words: ["agenda"], kinds: [] });
    expect(ask("Please resend the signed contract.")).toEqual({ words: ["signed", "contract"], kinds: [] });
    expect(ask("Send me the budget again, I lost it")).toEqual({ words: ["budget"], kinds: [] });
    expect(ask("I was wondering if you could send me the floor plan again?")).toEqual({ words: ["floor", "plan"], kinds: [] });
  });
  it("finds them in Spanish, accents or not", () => {
    expect(ask("¿Me reenvías el contrato?")).toEqual({ words: ["contrato"], kinds: [] });
    expect(ask("Hola Marta, mándame la factura de marzo otra vez")).toEqual({ words: ["factura", "marzo"], kinds: [] });
    expect(ask("¿Puedes enviarme el presupuesto?")).toEqual({ words: ["presupuesto"], kinds: [] });
    expect(ask("me lo podrias mandar de nuevo? el plano")).not.toBeNull();
    expect(ask("¿Me puedes pasar el contrato firmado?")).toEqual({ words: ["contrato", "firmado"], kinds: [] });
  });
  it("an ask that names nothing, or only a kind of file", () => {
    expect(ask("Can you send it again?")).toEqual({ words: [], kinds: [] });
    expect(ask("Please resend the file, it didn't open.")).toEqual({ words: [], kinds: [] });
    expect(ask("Could you resend the PDF?")).toEqual({ words: [], kinds: ["pdf"] });
    expect(ask("Can you send over the deck from last week?")).toEqual({ words: [], kinds: ["deck"] });
    expect(ask("¿Me reenvías las fotos?")).toEqual({ words: [], kinds: ["image"] });
  });
  it("reads the name before the verb when the ask points back at it", () => {
    expect(ask("The W-9 you sent, could you resend it?")).toEqual({ words: ["w9"], kinds: [] });
    // a greeting's name is nobody's file
    expect(ask("Hi Ana, can you resend it?")).toEqual({ words: [], kinds: [] });
  });
});

let nextId = 1;
const part = (filename: string, over: Partial<SentFilePart> = {}): SentFilePart => ({ id: nextId++, filename, mime: filename.endsWith(".pdf") ? "application/pdf" : "application/octet-stream", size: 100, contentId: null, assetId: `a${nextId}`, ...over });
const sent = (messageId: number, threadId: number, date: number, ...files: SentFilePart[]): SentFiles => ({ messageId, threadId, date, recipients: ["ana@x.test"], files });
const named = (...words: string[]): FileAsk => ({ words, kinds: [] });
const pick = (ask: FileAsk, list: SentFiles[], threadId = 99, o?: Parameters<typeof pickSentFile>[3]) => pickSentFile(ask, list, threadId, o)?.file.filename ?? null;

describe("pickSentFile (plan 434)", () => {
  it("matches a named ask across conversations, versions folded to the newest one sent", () => {
    const list = [sent(3, 20, 3000, part("Proposal_v3.pdf")), sent(2, 10, 2500, part("Invoice 2026-03.pdf")), sent(1, 10, 2000, part("Proposal_v2.pdf"))];
    expect(pick(named("proposal"), list)).toBe("Proposal_v3.pdf");
    expect(pick(named("invoice"), list)).toBe("Invoice 2026-03.pdf");
    expect(pickSentFile(named("proposal"), list, 99)?.message.messageId).toBe(3);
  });
  it("tells versions apart when the ask names one", () => {
    const list = [sent(3, 20, 3000, part("Proposal_v3.pdf")), sent(1, 10, 2000, part("Proposal_v2.pdf")), sent(0, 10, 1000, part("Proposal final.pdf"))];
    expect(pick(named("proposal", "v2"), list)).toBe("Proposal_v2.pdf");
    expect(pick(named("final", "proposal"), list)).toBe("Proposal final.pdf");
  });
  it("a version or month the ask names is required: the wrong copy is never offered (Codex code review)", () => {
    expect(pick(named("proposal", "v2"), [sent(3, 20, 3000, part("Proposal_v3.pdf"))])).toBeNull();
    expect(ask("Could you resend the invoice for March?")).toEqual({ words: ["invoice", "march"], kinds: [] });
    expect(pick(ask("Could you resend the invoice for March?")!, [sent(1, 1, 1, part("Invoice April.pdf"))])).toBeNull();
    expect(pick(ask("Could you resend the invoice for March?")!, [sent(2, 1, 2, part("Invoice April.pdf")), sent(1, 1, 1, part("Invoice March.pdf"))])).toBe("Invoice March.pdf");
    // what follows the name that isn't a version or a month pins nothing
    expect(ask("Could you resend the proposal before the 3pm call?")).toEqual({ words: ["proposal"], kinds: [] });
    // round 2: a version is a whole word ("v2" is never v20), "version 2" is v2, "Q 3" is q3
    expect(pick(named("proposal", "v2"), [sent(3, 20, 3000, part("Proposal_v20.pdf"))])).toBeNull();
    expect(ask("Could you resend proposal version 2?")).toEqual({ words: ["proposal", "v2"], kinds: [] });
    expect(pick(ask("Could you resend proposal version 2?")!, [sent(3, 20, 3000, part("Proposal_v3.pdf")), sent(2, 20, 2000, part("Proposal_v2.pdf"))])).toBe("Proposal_v2.pdf");
    expect(ask("Can you resend the Q 3 numbers?")).toEqual({ words: ["q3", "numbers"], kinds: [] });
    expect(pick(ask("Can you resend the Q 3 numbers?")!, [sent(1, 1, 1, part("Q4Numbers.xlsx"))])).toBeNull();
    // a kind with a month pins it; when it's wanted pins nothing
    expect(pick(ask("Could you resend the PDF for March?")!, [sent(2, 7, 2, part("April report.pdf")), sent(1, 7, 1, part("March report.pdf"))])).toBe("March report.pdf");
    expect(ask("Could you resend the proposal before the final deadline?")).toEqual({ words: ["proposal"], kinds: [] });
  });
  it("offers nothing on a tie between two different files", () => {
    expect(pick(named("proposal"), [sent(1, 1, 2, part("Proposal.pdf")), sent(2, 1, 1, part("Proposal.docx"))])).toBeNull();
    expect(pick(named("proposal"), [sent(1, 1, 1, part("Acme proposal.pdf"), part("Beta proposal.pdf"))])).toBeNull();
  });
  it("breaks a tie with the file the ask names best", () => {
    expect(pick(named("proposal"), [sent(1, 1, 2, part("Proposal budget.xlsx")), sent(2, 1, 1, part("Proposal.pdf"))])).toBe("Proposal.pdf");
  });
  it("needs half the named words, and a word that means something", () => {
    expect(pick(named("agenda"), [sent(1, 1, 1, part("Meeting notes.pdf"))])).toBeNull();
    expect(pick(named("signed", "contract"), [sent(1, 1, 1, part("Contract.pdf"))])).toBe("Contract.pdf");
    expect(pick(named("floor", "plan", "kitchen"), [sent(1, 1, 1, part("Plan.pdf"))])).toBeNull();
  });
  it("folds case, accents, separators, plurals and letters with numbers", () => {
    expect(pick(named("contrato", "firmado"), [sent(1, 1, 1, part("CONTRATO_Firmado-final.pdf"))])).toBe("CONTRATO_Firmado-final.pdf");
    expect(pick(named("w9"), [sent(1, 1, 1, part("W-9 form (1).pdf"))])).toBe("W-9 form (1).pdf");
    // a name that is only a code is still a file
    expect(pick(named("w9"), [sent(1, 1, 1, part("W-9.pdf"))])).toBe("W-9.pdf");
    expect(pick(named("numbers"), [sent(1, 1, 1, part("Q3Number.xlsx"))])).toBe("Q3Number.xlsx");
    expect(pick(named("presupuesto"), [sent(1, 1, 1, part("Presupuésto reforma.pdf"))])).toBe("Presupuésto reforma.pdf");
  });
  it("narrows by kind", () => {
    expect(pick({ words: ["plan"], kinds: ["spreadsheet"] }, [sent(1, 1, 1, part("Plan.pdf"), part("Plan.xlsx"))])).toBe("Plan.xlsx");
  });
  it("an unnamed ask: only this conversation's newest message with files, and only one file", () => {
    const list = [sent(5, 10, 3000, part("Elsewhere.pdf")), sent(4, 7, 2000, part("Report.pdf")), sent(3, 7, 1000, part("Report draft.pdf"))];
    expect(pick(named(), list, 7)).toBe("Report.pdf");
    expect(pick(named(), list, 8)).toBeNull();
    const two = [sent(4, 7, 2000, part("Report.pdf"), part("Numbers.xlsx")), sent(3, 7, 1000, part("Old.pdf"))];
    expect(pick(named(), two, 7)).toBeNull();
    expect(pick({ words: [], kinds: ["pdf"] }, two, 7)).toBe("Report.pdf");
    // what kind is asked for is looked for in older messages too
    expect(pick({ words: [], kinds: ["deck"] }, [sent(4, 7, 2000, part("Report.pdf")), sent(3, 7, 1000, part("Pitch.key"))], 7)).toBe("Pitch.key");
  });
  it("a picture with a Content-ID: never the file when nothing is named, unless pictures are asked for", () => {
    const logo = part("logo.png", { mime: "image/png", contentId: "logo@x" });
    expect(pick(named(), [sent(1, 10, 1, part("Report.pdf"), logo)], 10)).toBe("Report.pdf");
    expect(pick({ words: [], kinds: ["image"] }, [sent(1, 10, 1, part("Kitchen.jpg", { mime: "image/jpeg", contentId: "k@x" }))], 10)).toBe("Kitchen.jpg");
    expect(pick(named("kitchen"), [sent(1, 10, 1, part("Kitchen.jpg", { mime: "image/jpeg", contentId: "k@x" }))])).toBe("Kitchen.jpg");
  });
  it("offers nothing once the draft carries the file asked for", () => {
    const report = part("Report.pdf", { assetId: "r" });
    expect(pick(named("report"), [sent(1, 1, 1000, report)], 99, { has: (f) => f.assetId === "r" })).toBeNull();
    // the draft has answered the ask: an older copy isn't offered in its place
    expect(pick(named("report"), [sent(1, 1, 1000, report), sent(2, 1, 10, part("Report final.pdf"))], 99, { has: (f) => f.assetId === "r" })).toBeNull();
    expect(pick(named(), [sent(1, 1, 1000, report)], 1, { has: (f) => f.assetId === "r" })).toBeNull();
  });
});

describe("fileAskCandidates (plan 434's revision): what the model chooses among", () => {
  const part = (id: number, filename: string, size = 10): SentFilePart => ({ id, filename, mime: "application/pdf", size, contentId: null });
  const message = (messageId: number, threadId: number, date: number, files: SentFilePart[], recipients = ["ana@x.test"]): SentFiles => ({ messageId, threadId, date, recipients, files });

  it("this conversation's files first, though older than 20 from elsewhere (Codex critique 6)", () => {
    const elsewhere = Array.from({ length: 25 }, (_, i) => message(100 + i, 9, 1000 - i, [part(100 + i, `Other ${i}.pdf`)]));
    const here = message(1, 7, 1, [part(1, "Contract.pdf")]);
    const out = fileAskCandidates([...elsewhere, here], 7);
    expect(out).toHaveLength(20);
    expect(out[0]!.file.filename).toBe("Contract.pdf");
    expect(out[1]!.file.filename).toBe("Other 0.pdf");
  });

  it("a file sent twice is one only when its name, size and recipients match: the newest stands", () => {
    const sent = [
      message(3, 9, 30, [part(3, "Plan.pdf")]),
      message(2, 9, 20, [part(2, "Plan.pdf")]),
      message(1, 9, 10, [part(1, "Plan.pdf")], ["ana@x.test", "ben@x.test"]),
      message(0, 9, 5, [part(0, "Plan.pdf", 99)]),
    ];
    expect(fileAskCandidates(sent, 7).map((c) => c.message.messageId)).toEqual([3, 1, 0]);
  });
});

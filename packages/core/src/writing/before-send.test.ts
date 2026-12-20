import { describe, expect, it } from "vitest";
import type { Address, MessageDetail, ThreadDetail } from "../types";
import { beforeSendFinding, DRAFT_CHECKS_MAX, draftChecksSchema, mentionsAttachment, parseDraftChecks, quoteDismissal, quoteNewcomers, repliedSince, withChecks, withoutChecks } from "./before-send";

describe("mentionsAttachment: someone else's attachment isn't yours to send", () => {
  it.each([
    "Thanks for the attached contract.",
    "I couldn't open your attachment.",
    "Thanks for attaching it!",
    "The attachment you sent is blank.",
    "Can you resend the attached file?",
    "I can't find the attached invoice.",
    "Did you get the attachment?",
    "Your attached spreadsheet looks good.",
    "Is the file attached to the ticket?",
    "Can you try attaching it again?",
    'The template says "see attached." at the bottom.',
    "The template says “see attached.” at the bottom.",
    "> I've attached the deck\nThanks, got it.",
    "Gracias por el archivo adjunto.",
    "No veo el adjunto.",
    "No puedo ver el adjunto.",
    "El adjunto no se abre.",
    "Por favor, adjunte su CV.",
    "Revisé tu adjunto el lunes.",
    "¿Te adjunto el contrato?",
    "¿Te lo adjunto en PDF?",
    "¿Adjunto el informe o lo imprimo?",
    "No se adjunta ningún archivo.",
    "No te adjunto el contrato todavía.",
    "Aún no he adjuntado el PDF.",
    "The file isn't attached.",
    "The contract is not attached.",
    "Is the contract attached?",
    "Let me know if the file is attached.",
    "I don't know where the form is attached.",
    "¿Quieres que te adjunte el contrato?",
    "No te he adjuntado el PDF.",
    "Todavía no te lo adjunto.",
    "Please check the file is attached.",
    "",
  ])("%j: no", (text) => expect(mentionsAttachment(text)).toBe(false));
});

describe("mentionsAttachment: sending phrasing", () => {
  it.each([
    "I've attached the deck.",
    "I’ve attached the deck.",
    "Hi Ana, I attached the slides from today.",
    "We have attached the signed copy.",
    "I'm attaching the plan for next week.",
    "Thanks!\nAttaching the plan now.",
    "Attached is the report.",
    "Attached: Q3 numbers",
    "Please find attached the invoice.",
    "See attached.",
    "Kindly find attached our offer.",
    "Here's the attachment we talked about.",
    "I've enclosed the form.",
    "Please find enclosed the form.",
    "Attached you'll find the agenda.",
    "Notes (see attached) for Monday.",
    "I'm sending the contract as an attachment.",
    "Te adjunto el contrato.",
    "Le adjunto la factura de marzo.",
    "Adjunto el informe.",
    "Hola Ana. Adjunta va la factura.",
    "Va adjunta la factura.",
    "Van adjuntos los planos.",
    "He adjuntado el PDF.",
    "Te envío el contrato adjunto.",
    "Se adjunta el documento.",
    "Encontrarás adjunto el informe.",
    "Ya te adjunté las fotos.",
    "TE ADJUNTO EL CONTRATO",
    "¿Puedes firmar el contrato que te adjunto?",
    "The signed contract is attached.",
    "The slides are attached below.",
    "Both files are attached",
    "The contract is attached, as requested.",
    "Hola Ana:\nTe adjunto el contrato.",
    "Thanks.\n\n\n\nAttached is the report.",
  ])("%j: yes", (text) => expect(mentionsAttachment(text)).toBe(true));
});

const me: Address = { name: "Me", email: "me@example.com" };
const ana: Address = { name: "Ana Ruiz", email: "ana@example.com" };
const ben: Address = { name: "Ben Ito", email: "ben@example.com" };
const cy: Address = { name: "Cy", email: "cy@example.com" };
const mine = (email: string) => email.toLowerCase() === me.email;

function msg(id: number, date: number, from: Address, over: Partial<MessageDetail> = {}): MessageDetail {
  return {
    id, threadId: 1, accountId: 1, from, replyTo: [], to: [me], cc: [], subject: "s", date, snippet: "", bodyText: "", bodyHtml: null, bodyState: "full",
    isRead: true, isStarred: false, isSent: false, hasAttachments: false, rfcMessageId: null, references: [], listId: null, attachments: [], ...over,
  };
}
const thread = (messages: MessageDetail[]): ThreadDetail => ({ thread: { id: 1, inInbox: true, inTrash: false, inSpam: false } as ThreadDetail["thread"], messages });

describe("mentionsAttachment: rating round 2's misses", () => {
  it.each([
    "Hi Dana, see the attached plan.",
    "see the attached plan",
    "Hi Dana, attached is the plan.",
    "You can find the plan attached.",
    "Please take a look at the attached deck.",
    "Mira el archivo adjunto.",
    "Revisa los planos adjuntos, por favor.",
    "Hola Ana, adjunto el plan.",
    "El plan está adjunto.",
    "Los contratos ya están adjuntos.",
    // Codex's code review: a relative clause's "que" is no doubt
    "El documento que pediste está adjunto.",
  ])("%s", (text) => expect(mentionsAttachment(text)).toBe(true));
  it.each([
    "Did you see the attached plan?",
    "Hi Ana, thanks for the attached contract.",
    "Hi Dana, I couldn't find the attachment.",
    "No encuentro el plan adjunto.",
    "¿Viste el plan adjunto?",
    "No sé si está adjunto.",
    "¿Está adjunto?",
    "Comprueba que el plan está adjunto.",
    // Codex's code review: a condition, and checking whether it is
    "If you can see the attached plan, please confirm.",
    "Revisa si está adjunto.",
    "Mira si el plan está adjunto.",
    // Codex's code review, round 2: asking to check, and a guess
    "Could you please see if it is attached?",
    "Please see if the file is attached.",
    "Supongo que el plan está adjunto.",
    "Creo que el contrato ya está adjunto.",
  ])("not: %s", (text) => expect(mentionsAttachment(text)).toBe(false));
});

describe("repliedSince", () => {
  const source = msg(1, 1000, ana);
  it("a later unread message from someone else", () => {
    const found = repliedSince(thread([source, msg(2, 2000, ben, { isRead: false })]), 1, mine);
    expect(found).toEqual({ kind: "replied", people: [ben], messageIds: [2], newest: 2000 });
  });
  it("each person once, in the order they wrote; the newest date", () => {
    const found = repliedSince(thread([source, msg(3, 3000, ben, { isRead: false }), msg(2, 2000, ben, { isRead: false }), msg(4, 4000, cy, { isRead: false })]), 1, mine);
    expect(found?.people).toEqual([ben, cy]);
    expect(found?.messageIds).toEqual([2, 3, 4]);
    expect(found?.newest).toBe(4000);
  });
  it("not mine, read, a draft, spam, trash, seen, or before the source", () => {
    const t = thread([
      msg(0, 500, ben, { isRead: false }),
      source,
      msg(2, 2000, me, { isRead: false }),
      msg(3, 2000, ben, { isRead: false, isSent: true }),
      msg(4, 2000, ben),
      msg(5, 2000, ben, { isRead: false, isDraft: true }),
      msg(6, 2000, ben, { isRead: false, isSpam: true }),
      msg(7, 2000, ben, { isRead: false, isTrash: true }),
      msg(8, 2000, ben, { isRead: false }),
    ]);
    expect(repliedSince(t, 1, mine, [8])).toBeNull();
    expect(repliedSince(t, 1, mine)?.messageIds).toEqual([8]);
  });
  it("a tie in date goes by id, as the reader's order does", () => {
    expect(repliedSince(thread([source, msg(0, 1000, ben, { isRead: false })]), 1, mine)).toBeNull();
    expect(repliedSince(thread([source, msg(2, 1000, ben, { isRead: false })]), 1, mine)?.messageIds).toEqual([2]);
  });
  it("no source, or a source that isn't in the conversation: nothing", () => {
    const t = thread([source, msg(2, 2000, ben, { isRead: false })]);
    expect(repliedSince(t, null, mine)).toBeNull();
    expect(repliedSince(t, 99, mine)).toBeNull();
  });
});

describe("quoteNewcomers", () => {
  const source = msg(1, 1000, ana, { to: [me], cc: [ben], replyTo: [{ name: "", email: "list@example.com" }] });
  it("someone who wasn't on the quoted message", () => {
    expect(quoteNewcomers([ana, cy], source, mine)).toEqual({ kind: "quote", sourceId: 1, people: [cy] });
  });
  it("From, To, Cc and Reply-To were on it; me never counts; each person once", () => {
    expect(quoteNewcomers([ana, ben, me, { name: "", email: "LIST@example.com" }], source, mine)).toBeNull();
    expect(quoteNewcomers([cy, { name: "Cy", email: "CY@example.com" }], source, mine)?.people).toEqual([cy]);
  });
  it("a message without a Reply-To list (or To, or Cc) is read as empty, never thrown on", () => {
    const bare = { ...msg(3, 3000, ana), replyTo: undefined, cc: undefined } as unknown as MessageDetail;
    expect(quoteNewcomers([cy], bare, mine)?.people).toEqual([cy]);
  });
  it("someone from an earlier message who wasn't on the quoted one is new", () => {
    expect(quoteNewcomers([cy], msg(2, 2000, ana, { to: [me] }), mine)?.people).toEqual([cy]);
  });
  it("dismissed people stay quiet for that message's quote; another message's asks again (Codex review); an unfinished address isn't anyone", () => {
    const told = quoteDismissal(quoteNewcomers([cy], source, mine)!);
    expect(told).toEqual(["1:cy@example.com"]);
    expect(quoteNewcomers([cy], source, mine, told)).toBeNull();
    expect(quoteNewcomers([cy], msg(2, 2000, ana, { to: [me] }), mine, told)?.people).toEqual([cy]);
    expect(quoteNewcomers([cy], source, mine, ["cy@example.com"])?.people).toEqual([cy]);
    expect(quoteNewcomers([{ name: "", email: "bob" }], source, mine)).toBeNull();
    expect(quoteNewcomers([{ name: "", email: "bob@" }], source, mine)).toBeNull();
    expect(quoteNewcomers([{ name: "", email: "bob@exam" }], source, mine)).toBeNull();
  });
});

describe("one line at a time", () => {
  const replied = { kind: "replied" as const, people: [ben], messageIds: [2], newest: 2 };
  const quote = { kind: "quote" as const, sourceId: 1, people: [cy] };
  it("replied, then the quote, then the attachment", () => {
    expect(beforeSendFinding({ replied, quote, attachment: true })).toBe(replied);
    expect(beforeSendFinding({ replied: null, quote, attachment: true })).toBe(quote);
    expect(beforeSendFinding({ replied: null, quote: null, attachment: true })).toEqual({ kind: "attachment" });
    expect(beforeSendFinding({ replied: null, quote: null, attachment: false })).toBeNull();
  });
});

describe("the draft's checks", () => {
  it("merge, each once, and keep the newest within the bounds the store accepts", () => {
    expect(withChecks(null, { attachment: true })).toEqual({ attachment: true });
    expect(withChecks({ replied: [1, 2] }, { replied: [2, 3] })).toEqual({ replied: [1, 2, 3] });
    const many = Array.from({ length: DRAFT_CHECKS_MAX.quote + 50 }, (_, i) => `p${i}@example.com`);
    const kept = withChecks({ quote: many.slice(0, 100) }, { quote: many });
    expect(kept.quote).toHaveLength(DRAFT_CHECKS_MAX.quote);
    expect(kept.quote!.at(-1)).toBe(many.at(-1));
    expect(draftChecksSchema.safeParse(kept).success).toBe(true);
    const ids = withChecks(null, { replied: Array.from({ length: 300 }, (_, i) => i + 1) });
    expect(draftChecksSchema.safeParse(ids).success).toBe(true);
    // plan 434: the file offer's × by the message that asked, with the others kept
    expect(withChecks({ attachment: true, sentFile: [5] }, { sentFile: [5, 9] })).toEqual({ attachment: true, sentFile: [5, 9] });
    const files = withChecks(null, { sentFile: Array.from({ length: 80 }, (_, i) => i + 1) });
    expect(files.sentFile).toHaveLength(DRAFT_CHECKS_MAX.sentFile);
    // plan 511: the times put away, as bounded, and read back as stored
    const times = withChecks({ sentFile: [5], times: [1, 2] }, { times: [2, 3] });
    expect(times).toEqual({ sentFile: [5], times: [1, 2, 3] });
    expect(parseDraftChecks(JSON.stringify(times))).toEqual(times);
    expect(withChecks(null, { times: Array.from({ length: 80 }, (_, i) => i) }).times).toHaveLength(DRAFT_CHECKS_MAX.times);
    expect(draftChecksSchema.safeParse(files).success).toBe(true);
  });
  it("the schema refuses what isn't a check", () => {
    expect(draftChecksSchema.safeParse({ attachment: false }).success).toBe(false);
    expect(draftChecksSchema.safeParse({ other: 1 }).success).toBe(false);
    expect(draftChecksSchema.safeParse({ replied: [0] }).success).toBe(false);
  });
});

describe("withoutChecks (an Undo of ×, rating round 2)", () => {
  it("takes out only what it names; anything added since stays", () => {
    expect(withoutChecks({ replied: [1, 2], quote: ["7:a"], attachment: true, sentFile: [5, 9] }, { sentFile: [5] })).toEqual({ replied: [1, 2], quote: ["7:a"], attachment: true, sentFile: [9] });
    expect(withoutChecks({ attachment: true, times: [1, 2] }, { times: [1] })).toEqual({ attachment: true, times: [2] });
    expect(withoutChecks({ attachment: true, replied: [3] }, { attachment: true })).toEqual({ replied: [3] });
    expect(withoutChecks({ quote: ["7:a", "7:b"] }, { quote: ["7:a", "7:b"] })).toEqual({});
    expect(withoutChecks(null, { replied: [1] })).toEqual({});
  });
});

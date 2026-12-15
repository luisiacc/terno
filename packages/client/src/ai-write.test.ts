import { signatureImageCid, WAITING_WINDOW_MS, WRITING_ONE_OFF_MAX } from "@terno/core";
import { describe, expect, it } from "vitest";
import { composeRequest, FORMAL, SHORTER, WARMER, waitsForReply, writeInstruction } from "./ai-write";
import { NO_AUTO, type DraftFields } from "./draft-fields";

const fields = (over: Partial<DraftFields> = {}): DraftFields => ({
  accountId: 1, threadId: 7, mode: "reply", toText: "Marta Ruiz <marta@example.com>, not an address", ccText: "", bccText: "", auto: NO_AUTO,
  subject: "Re: Lease", subjectEdited: false, bodyText: "", bodyHtml: "", quotedText: "", includeQuote: true, inReplyToMessageId: 42, forwardOfMessageId: null, uiState: "open", ...over,
});
const ask = { requestId: "r1", session: "s1", op: { kind: "asIs", instruction: "Say yes" }, signature: "Luis", timezone: "Europe/Madrid" } as const;

describe("Write's request (plan 380 §5, the desktop's ai.compose rules)", () => {
  it("a tone is the desktop's words for the model, on their own line after what to say, kept whole at the limit", () => {
    expect(writeInstruction("  Say yes  ", null)).toBe("Say yes");
    expect(writeInstruction("Say yes", "brief")).toBe(`Say yes\n\n${SHORTER}`);
    expect(writeInstruction("", "warm")).toBe(WARMER);
    const long = writeInstruction("x".repeat(5000), "formal");
    expect(long.length).toBeLessThanOrEqual(WRITING_ONE_OFF_MAX);
    expect(long.endsWith(FORMAL)).toBe(true);
  });

  it("a reply answers its message, to the valid recipients, with the words already written as the draft", () => {
    const r = composeRequest(fields({ bodyText: "signed, ask about the 30th" }), ask);
    expect(r).toMatchObject({ kind: "reply", threadId: 7, answeringMessageId: 42, to: [{ name: "Marta Ruiz", email: "marta@example.com" }], cc: [], subject: "Re: Lease", needsSubject: false, instruction: "Say yes", draft: "signed, ask about the 30th", signature: "Luis", timezone: "Europe/Madrid", attachments: [] });
    expect(composeRequest(fields(), ask)).not.toHaveProperty("draft");
  });

  it("a new message with no subject asks for one; a forward is written as new mail; a pill's answer goes as its decision", () => {
    const r = composeRequest(fields({ mode: "new", threadId: null, subject: " ", inReplyToMessageId: null }), { ...ask, op: { kind: "decision", decision: { kind: "yes", label: "Signed" } } } as const);
    expect(r).toMatchObject({ kind: "new", needsSubject: true, decision: { kind: "yes", label: "Signed" } });
    expect(r).not.toHaveProperty("threadId");
    expect(r).not.toHaveProperty("answeringMessageId");
    expect(composeRequest(fields({ mode: "forward" }), ask)).toMatchObject({ kind: "new", needsSubject: false });
  });

  it("a forward answers the message it forwards; Ask's task carries its space and reference mail (plan 448)", () => {
    expect(composeRequest(fields({ mode: "forward", inReplyToMessageId: null, forwardOfMessageId: 51 }), ask)).toMatchObject({ kind: "new", answeringMessageId: 51 });
    const r = composeRequest(fields(), { ...ask, scope: { accounts: [2], references: [8, 9] } });
    expect(r).toMatchObject({ accounts: [2], sourceMessageIds: [8, 9] });
    // every account, and nothing to read: neither is sent
    const plain = composeRequest(fields(), { ...ask, scope: { accounts: null, references: [] } });
    expect(plain).not.toHaveProperty("accounts");
    expect(plain).not.toHaveProperty("sourceMessageIds");
  });

  it("plan 462 (Codex 4): each op sends only what it means: a note as the instruction, Improve the body as the draft, a refinement the text it rewrites, a fill the gaps", () => {
    const body = fields({ bodyText: "thursday works, sending lease + id" });
    const note = composeRequest(body, { ...ask, op: { kind: "note", note: "thursday works, sending lease + id" } });
    expect(note).toMatchObject({ instruction: "thursday works, sending lease + id" });
    expect(note).not.toHaveProperty("draft");
    expect(composeRequest(fields(), { ...ask, op: { kind: "oneTap" } })).toMatchObject({ instruction: "" });
    const improve = composeRequest(fields({ bodyText: "Hi Marta, Thursday is fine." }), { ...ask, op: { kind: "improve" } });
    expect(improve).toMatchObject({ instruction: "", draft: "Hi Marta, Thursday is fine." });
    const refine = composeRequest(fields({ bodyText: "Hi Marta, Thursday at 10 works." }), { ...ask, op: { kind: "refine", previous: "Hi Marta, Thursday at 10 works.", tone: "warm" } });
    expect(refine).toMatchObject({ instruction: WARMER, previousDraft: "Hi Marta, Thursday at 10 works." });
    expect(refine).not.toHaveProperty("draft");
    const fill = composeRequest(fields({ bodyText: "See you [day]." }), { ...ask, op: { kind: "fill", text: "See you [day].", gaps: [{ from: 8, to: 13 }] } });
    expect(fill).toMatchObject({ instruction: "", fill: { text: "See you [day].", gaps: [{ from: 8, to: 13 }] } });
    expect(fill).not.toHaveProperty("draft");
    // a task's space stays on every op (plan 448)
    expect(composeRequest(fields(), { ...ask, op: { kind: "refine", previous: "x", tone: "brief" }, scope: { accounts: [2], references: [8] } })).toMatchObject({ accounts: [2], sourceMessageIds: [8], instruction: SHORTER });
  });

  it("names the files attached, never the signature's own pictures", () => {
    const attachments = [{ assetId: "a", filename: "lease.pdf", mime: "application/pdf", size: 1 }, { assetId: "b", filename: "logo.png", mime: "image/png", size: 1, contentId: signatureImageCid("0".repeat(32)) }];
    expect(composeRequest(fields({ attachments } as Partial<DraftFields>), ask).attachments).toEqual(["lease.pdf"]);
  });

  it("a conversation waits for a reply only within the window", () => {
    const now = 1_000_000_000_000;
    expect(waitsForReply({ waitingSince: now - 1000 }, now)).toBe(true);
    expect(waitsForReply({ waitingSince: now - WAITING_WINDOW_MS - 1 }, now)).toBe(false);
    expect(waitsForReply({ waitingSince: null }, now)).toBe(false);
    expect(waitsForReply({}, now)).toBe(false);
  });
});

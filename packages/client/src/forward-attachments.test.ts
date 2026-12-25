import { describe, expect, it } from "vitest";
import { nothingTyped, type DraftFields } from "./draft-fields";
import { removeDraftAttachment } from "./forward-attachments";

const UUID1 = "11111111-1111-4111-8111-111111111111";
const UUID2 = "22222222-2222-4222-8222-222222222222";
const orig = { assetId: UUID1, filename: "report.pdf", mime: "application/pdf", size: 400 };
const manual = { assetId: UUID2, filename: "notes.txt", mime: "text/plain", size: 80 };

const base = (over: Partial<DraftFields> = {}): DraftFields => ({
  accountId: 1,
  threadId: 7,
  mode: "forward",
  toText: "",
  ccText: "",
  bccText: "",
  auto: { to: [], cc: [], bcc: [] },
  subject: "Fwd: Q4",
  subjectEdited: false,
  bodyText: "",
  bodyHtml: "",
  attachments: [orig, manual],
  quotedText: "",
  includeQuote: true,
  inReplyToMessageId: null,
  forwardOfMessageId: 3,
  forwardExcluded: [],
  uiState: "open",
  ...over,
});

describe("removeDraftAttachment (plan 545)", () => {
  it("records removed original parts and ignores manually uploaded files", () => {
    const d = base();
    const afterManual = removeDraftAttachment(d, manual.assetId, { manualAssetIds: new Set([manual.assetId]), sourceParts: [orig] });
    expect(afterManual.attachments).toEqual([orig]);
    expect(afterManual.forwardExcluded).toBeUndefined();

    const afterOrig = removeDraftAttachment({ ...d, ...afterManual }, orig.assetId, { manualAssetIds: new Set([manual.assetId]), sourceParts: [orig] });
    expect(afterOrig.attachments).toEqual([]);
    expect(afterOrig.forwardExcluded).toEqual([{ assetId: UUID1, filename: "report.pdf", mime: "application/pdf", size: 400 }]);
  });

  it("treats explicit forward exclusions as authored work so collapsing does not discard the draft", () => {
    const d = base({ attachments: [], forwardExcluded: [{ assetId: UUID1, filename: "report.pdf", mime: "application/pdf", size: 400 }] });
    expect(nothingTyped(d)).toBe(false);
    expect(nothingTyped(base({ attachments: [], forwardExcluded: [] }))).toBe(true);
  });
});

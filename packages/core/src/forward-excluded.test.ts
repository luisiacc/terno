import { describe, expect, it } from "vitest";
import { forwardExcludedEntry, forwardExcludedJson, parseForwardExcluded, unexcludedForwardParts } from "./forward-excluded";

const UUID1 = "11111111-1111-4111-8111-111111111111";
const UUID2 = "22222222-2222-4222-8222-222222222222";
const UUID3 = "33333333-3333-4333-8333-333333333333";

describe("forwardExcluded (plan 545)", () => {
  it("distinguishes null (legacy unknown) from [] (modern no removals) and rejects corrupt data as null", () => {
    expect(parseForwardExcluded(null)).toBeNull();
    expect(parseForwardExcluded(undefined)).toBeNull();
    expect(parseForwardExcluded("[]")).toEqual([]);
    expect(parseForwardExcluded("not json")).toBeNull();
    expect(parseForwardExcluded(JSON.stringify([{ assetId: "not-a-uuid", filename: "a.pdf", mime: "application/pdf", size: 10 }]))).toBeNull();
    const entry = forwardExcludedEntry({ assetId: UUID1, filename: "report.pdf", mime: "application/pdf", size: 120 });
    expect(parseForwardExcluded(forwardExcludedJson([entry]))).toEqual([entry]);
    expect(forwardExcludedJson(null)).toBeNull();
  });

  it("strips local assetId when creating a portable backup entry", () => {
    const portable = forwardExcludedEntry({ assetId: UUID1, filename: "report.pdf", mime: "application/pdf", size: 120 }, true);
    expect(portable).toEqual({ filename: "report.pdf", mime: "application/pdf", size: 120 });
  });

  it("excludes parts by assetId and falls back to signature multiset on recapture or backup import", () => {
    const report = { assetId: UUID1, filename: "report.pdf", mime: "application/pdf", size: 500 };
    const slides = { assetId: UUID2, filename: "slides.pdf", mime: "application/pdf", size: 800 };
    // Exact assetId match
    expect(unexcludedForwardParts([report, slides], [], [forwardExcludedEntry(report)])).toEqual([slides]);
    // Recaptured original with a brand-new assetId still matches excluded signature
    const recapturedReport = { ...report, assetId: UUID3 };
    expect(unexcludedForwardParts([recapturedReport, slides], [], [forwardExcludedEntry(report)])).toEqual([slides]);
    // Portable entry without assetId (backup import) still matches
    expect(unexcludedForwardParts([recapturedReport, slides], [], [forwardExcludedEntry(report, true)])).toEqual([slides]);
    // Two identical siblings: removing one still leaves the other owed
    const dupA = { assetId: UUID1, filename: "photo.jpg", mime: "image/jpeg", size: 1024 };
    const dupB = { assetId: UUID2, filename: "photo.jpg", mime: "image/jpeg", size: 1024 };
    expect(unexcludedForwardParts([dupA, dupB], [], [forwardExcludedEntry(dupA, true)])).toEqual([dupB]);
    expect(unexcludedForwardParts([dupA, dupB], [], [forwardExcludedEntry(dupA, true), forwardExcludedEntry(dupB, true)])).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { REF_PROBE_HEAD, REF_PROBE_TAIL, referenceProbe, sharesReferences } from "./threading";

describe("referenceProbe (plan 391)", () => {
  it("looks up every ref of a short list", () => {
    expect(referenceProbe(["parent@x", "root@x"])).toEqual(["parent@x", "root@x"]);
    expect(referenceProbe([])).toEqual([]);
  });

  it("keeps In-Reply-To, the root and the nearest ancestors of a long list, and no more", () => {
    const refs = ["parent@x", "root@x", ...Array.from({ length: 100 }, (_, i) => `hop${i}@x`)];
    const probe = referenceProbe(refs);
    expect(probe).toHaveLength(REF_PROBE_HEAD + REF_PROBE_TAIL);
    expect(probe.slice(0, 2)).toEqual(["parent@x", "root@x"]);
    expect(probe.at(-1)).toBe("hop99@x");
    expect(probe).not.toContain("hop50@x");
  });

  it("is used by every kind of account but Gmail's, which names its conversations", () => {
    expect(["imap", "outlook"].map(sharesReferences)).toEqual([true, true]);
    expect(sharesReferences("gmail")).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { REF_PROBE_HEAD, REF_PROBE_TAIL, referenceProbe } from "./threading";

describe("referenceProbe (plan 391)", () => {
  it("looks up its own id and every ref of a short list", () => {
    expect(referenceProbe("me@x", ["parent@x", "root@x"])).toEqual(["me@x", "parent@x", "root@x"]);
    expect(referenceProbe(null, ["parent@x"])).toEqual(["parent@x"]);
  });

  it("keeps In-Reply-To, the root and the nearest ancestors of a long list, and no more", () => {
    const refs = ["parent@x", "root@x", ...Array.from({ length: 100 }, (_, i) => `hop${i}@x`)];
    const probe = referenceProbe("me@x", refs);
    expect(probe).toHaveLength(1 + REF_PROBE_HEAD + REF_PROBE_TAIL);
    expect(probe.slice(0, 3)).toEqual(["me@x", "parent@x", "root@x"]);
    expect(probe.at(-1)).toBe("hop99@x");
    expect(probe).not.toContain("hop50@x");
  });
});

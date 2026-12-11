import { describe, expect, it } from "vitest";
import { ENCODING_LABELS, encodingName } from "./encodings";

describe("the Encoding Standard's labels (plan 384 §2)", () => {
  it("names every label as Node's ICU TextDecoder does", () => {
    const wrong = ENCODING_LABELS.filter((label) => {
      if (encodingName(label) === "replacement") return false; // TextDecoder refuses it; checked below
      return new TextDecoder(label).encoding !== encodingName(label);
    });
    expect(wrong).toEqual([]);
    expect(ENCODING_LABELS.length).toBeGreaterThan(200);
  });

  it("trims ASCII whitespace and ignores case; an unknown label is null", () => {
    expect(encodingName("  Shift_JIS\n")).toBe("shift_jis");
    expect(encodingName("UTF8")).toBe("utf-8");
    expect(encodingName("utf-7")).toBeNull();
    expect(() => new TextDecoder("iso-2022-kr")).toThrow(RangeError);
  });
});

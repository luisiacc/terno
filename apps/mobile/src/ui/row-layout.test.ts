import { describe, expect, it } from "vitest";
import { whenBeside } from "./row-layout";

describe("a person card row's when (plan 375; What matters' always goes under since plan 450)", () => {
  it("sits beside the sentence when short, under it when long", () => {
    expect(whenBeside("2:00 PM")).toBe(true);
    expect(whenBeside("Tue 9:00 AM")).toBe(true);
    expect(whenBeside(null)).toBe(true);
    expect(whenBeside("You said Tue 8 (missed) · needed Mon")).toBe(false);
  });
});

import { derive, EMPTY, serialize, type FieldState } from "@terno/client/recipient-field";
import { describe, expect, it } from "vitest";
import { backspace, commitText, tapChip, typed } from "./recipient-entry";

const emails = (s: FieldState) => s.chips.map((c) => c.address.email);
/** types `text` into the field one character at a time, as a keyboard does */
const typeIn = (state: FieldState, text: string, others: string[] = []) => {
  let s = state;
  for (const ch of text) s = typed(s, s.text, s.text + ch, others).state;
  return s;
};

describe("typing a recipient (plan 383)", () => {
  it("commits on , or ; and keeps the rest as typing", () => {
    const s = typeIn(EMPTY, "ana@x.io,bo");
    expect(emails(s)).toEqual(["ana@x.io"]);
    expect(s.text).toBe("bo");
    expect(emails(typeIn(s, "b@y.io;"))).toEqual(["ana@x.io", "bob@y.io"]);
  });

  it("never splits inside an open quote or bracket", () => {
    const s = typeIn(EMPTY, '"Pérez, Luis" <l@y.com>,');
    expect(s.chips.map((c) => [c.address.name, c.address.email])).toEqual([["Pérez, Luis", "l@y.com"]]);
    expect(s.text).toBe("");
  });

  it("commits on a space after a complete address, but a name with spaces is still being typed", () => {
    expect(emails(typeIn(EMPTY, "ana@x.io "))).toEqual(["ana@x.io"]);
    const name = typeIn(EMPTY, "Ana López ");
    expect(name.chips).toEqual([]);
    expect(name.text).toBe("Ana López ");
  });

  it("commits on Return (a new line) and takes a pasted list whole, what isn't an address kept to fix", () => {
    expect(emails(typed(EMPTY, "", "ana@x.io\n", []).state)).toEqual(["ana@x.io"]);
    const pasted = typed(EMPTY, "", "ana@x.io; Bob <bob@y.io>\nbad@", []);
    expect(emails(pasted.state)).toEqual(["ana@x.io", "bob@y.io", "bad@"]);
    expect(pasted.state.chips.map((c) => c.valid)).toEqual([true, true, false]);
    expect(pasted.added).toHaveLength(3);
    // a pasted name alone is typing
    expect(typed(EMPTY, "", "Ana López", []).state).toMatchObject({ chips: [], text: "Ana López" });
  });

  it("deleting a separator is editing, never a commit", () => {
    const s = { ...EMPTY, text: "ana@x.io," };
    expect(typed(s, "ana@x.io,", "ana@x.io", []).state).toMatchObject({ chips: [], text: "ana@x.io" });
  });

  it("puts nobody in twice, in this field or the draft's others, and says who was already there", () => {
    const s = derive("Ana <ana@x.io>", false);
    const again = typed(s, "", "ANA@x.io,", []);
    expect(emails(again.state)).toEqual(["ana@x.io"]);
    expect(again.added).toEqual([]);
    expect(again.already?.email).toBe("ANA@x.io");
    const inCc = commitText(EMPTY, "bob@y.io", ["Bob <bob@y.io>"]);
    expect(inCc.state.chips).toEqual([]);
    expect(inCc.already?.email).toBe("bob@y.io");
    expect(commitText(EMPTY, "   ", []).already).toBeNull();
  });
});

describe("removing and editing chips (plan 383)", () => {
  it("Backspace with nothing typed selects the chip before, and the next one removes it", () => {
    const s = derive("a@x.io, b@x.io", false);
    const first = backspace(s, null);
    expect(first.selected).toBe(s.chips[1]!.key);
    expect(first.removed).toBeNull();
    const second = backspace(first.state, first.selected);
    expect(emails(second.state)).toEqual(["a@x.io"]);
    expect(second.removed?.address.email).toBe("b@x.io");
    expect(second.selected).toBeNull();
    // nothing before the caret, nothing happens
    expect(backspace(EMPTY, null)).toEqual({ state: EMPTY, selected: null, removed: null });
  });

  it("a tap selects; a tap on the selected chip turns it back into text in its place, and it commits back there", () => {
    const s = derive("a@x.io, Bob <b@x.io>, c@x.io", false);
    const bob = s.chips[1]!.key;
    const tapped = tapChip(s, null, bob);
    expect(tapped).toMatchObject({ selected: bob, editing: false });
    const editing = tapChip(tapped.state, tapped.selected, bob);
    expect(editing.editing).toBe(true);
    expect(editing.state).toMatchObject({ text: "Bob <b@x.io>", at: 1 });
    const back = typed(editing.state, editing.state.text, "Bobby <b@x.io>,", []).state;
    expect(back.chips.map((c) => c.address.name || c.address.email)).toEqual(["a@x.io", "Bobby", "c@x.io"]);
    expect(serialize(back)).toBe("a@x.io, Bobby <b@x.io>, c@x.io");
  });
});

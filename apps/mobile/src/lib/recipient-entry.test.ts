import { validRecipients } from "@terno/client/draft-fields";
import { derive, EMPTY, serialize, type FieldState } from "@terno/client/recipient-field";
import { describe, expect, it } from "vitest";
import { backspace, commitFields, commitText, insertedText, pickPerson, tapChip, typed } from "./recipient-entry";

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
    const tapped = tapChip(s, null, bob, []);
    expect(tapped).toMatchObject({ selected: bob, editing: false });
    const editing = tapChip(tapped.state, tapped.selected, bob, []);
    expect(editing.editing).toBe(true);
    expect(editing.state).toMatchObject({ text: "Bob <b@x.io>", at: 1 });
    const back = typed(editing.state, editing.state.text, "Bobby <b@x.io>,", []).state;
    expect(back.chips.map((c) => c.address.name || c.address.email)).toEqual(["a@x.io", "Bobby", "c@x.io"]);
    expect(serialize(back)).toBe("a@x.io, Bobby <b@x.io>, c@x.io");
  });
});

describe("Astra's review of the chips (plan 383)", () => {
  it("a paste over a longer selection is still a paste: the list goes in as chips (1)", () => {
    const was = "somebody I was typing";
    const s = { ...EMPTY, text: was };
    const pasted = typed(s, was, "a@x.io,bo", [], { start: 0, end: was.length });
    expect(emails(pasted.state)).toEqual(["a@x.io", "bo"]);
    // the field's selection unknown: what the two texts don't share is what came in
    expect(emails(typed(s, was, "a@x.io,bo", []).state)).toEqual(["a@x.io", "bo"]);
    expect(insertedText("ana@x", "ana@x.io", { start: 5, end: 5 })).toBe(".io");
    expect(insertedText("abc", "aXc")).toBe("X");
    // one character over a selection is typing, never a paste
    expect(typed({ ...EMPTY, text: "abc" }, "abc", "x", [], { start: 0, end: 3 }).state).toMatchObject({ chips: [], text: "x" });
  });

  it("a picked suggestion takes only the entry at the caret; the rest stays (1)", () => {
    const bob = { name: "Bob", email: "bob@y.io" };
    const end = pickPerson({ ...EMPTY, text: "a@x.io, bo" }, 10, bob, []);
    expect(emails(end.state)).toEqual(["a@x.io", "bob@y.io"]);
    expect(end.state.text).toBe("");
    const first = pickPerson({ ...EMPTY, text: "bo, a@x.io" }, 2, bob, []);
    expect(emails(first.state)).toEqual(["bob@y.io"]);
    expect(first.state.text).toBe("a@x.io");
    // already in Bcc: not put in, said
    const there = pickPerson({ ...EMPTY, text: "bo" }, 2, bob, ["bob@y.io"]);
    expect(there.state.chips).toEqual([]);
    expect(there.already).toBe(bob);
  });

  it("an entry that isn't an address, opened and closed again unchanged, is the same one entry (2)", () => {
    const s = derive('"a@example.com, b@example.com", c@x.io', false);
    const bad = s.chips[0]!.key;
    const open = tapChip(tapChip(s, null, bad, []).state, bad, bad, []);
    expect(open.state.text).toBe("a@example.com, b@example.com");
    expect(validRecipients(serialize(open.state)).map((a) => a.email)).toEqual(["c@x.io"]);
    const back = typed(open.state, open.state.text, `${open.state.text},`, []).state;
    expect(back.chips.map((c) => [c.address.email, c.valid])).toEqual([
      ["a@example.com, b@example.com", false],
      ["c@x.io", true],
    ]);
  });

  it("editing a chip commits what's typed against the other fields: Bcc's Bob stays in Bcc (3)", () => {
    const to = { ...derive("c@x.io", false), text: "bob@y.io" };
    const c = to.chips[0]!.key;
    const r = tapChip(to, c, c, ["Bob <bob@y.io>"]);
    expect(r.editing).toBe(true);
    expect(emails(r.state)).toEqual([]);
    expect(r.state.text).toBe("c@x.io");
    expect(r.already?.email).toBe("bob@y.io");
  });

  it("Send commits every field by the same rule: an address stays where it was first committed (3)", () => {
    const r = commitFields({ to: { ...EMPTY, text: "Bob <bob@y.io>" }, cc: { ...EMPTY, text: "ana@x.io" }, bcc: derive("bob@y.io", false) });
    expect([emails(r.fields.to), emails(r.fields.cc), emails(r.fields.bcc)]).toEqual([[], ["ana@x.io"], ["bob@y.io"]]);
    expect(r.already.map((a) => a.email)).toEqual(["bob@y.io"]);
    // typed in two fields, neither committed: the first has it
    const both = commitFields({ to: { ...EMPTY, text: "ana@x.io" }, cc: EMPTY, bcc: { ...EMPTY, text: "ANA@x.io" } });
    expect([emails(both.fields.to), emails(both.fields.bcc)]).toEqual([["ana@x.io"], []]);
  });
});

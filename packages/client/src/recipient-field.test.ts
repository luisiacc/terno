/**
 * The chips' model (plan 34; plan 383 moved it here for the phone): a field's text read into chips and written back,
 * commits, inserts, edits and removals, and a removed field brought back.
 */
import { describe, expect, it } from "vitest";
import { validRecipients } from "./draft-fields";
import { chipLabel, chipName, chipNoReply, commit, derive, edit, EMPTY, firstInvalid, insert, remove, restoreRemoved, serialize, unclosed, type FieldState } from "./recipient-field";

describe("a removed field brought back (plan 186)", () => {
  it("is what it was when nothing went in since", () => {
    expect(restoreRemoved("Ana <ana@x.com>, bob@y.com", "")).toBe("Ana <ana@x.com>, bob@y.com");
  });
  it("goes before what went in since, an address in both once, nothing lost", () => {
    expect(restoreRemoved("Ana <ana@x.com>, bob@y.com", "BOB@y.com, cy@z.com")).toBe("Ana <ana@x.com>, BOB@y.com, cy@z.com");
    expect(restoreRemoved("ana@x.com", "not-an-address")).toBe("ana@x.com, not-an-address");
  });
});

/** The field's text after a state, read back as a reload would (unfocused). */
const reread = (s: FieldState) => derive(serialize(s), false);
const emailsOf = (s: FieldState) => s.chips.map((c) => c.address.email);

describe("chips (plan 34)", () => {
  it("reads a field's text: unfocused everything is a chip; focused, an entry with no separator after it is still being typed", () => {
    const value = 'Ana <ana@x.io>, "Pérez, Luis" <l@y.com>, bo';
    expect(emailsOf(derive(value, false))).toEqual(["ana@x.io", "l@y.com", "bo"]);
    const typing = derive(value, true);
    expect(emailsOf(typing)).toEqual(["ana@x.io", "l@y.com"]);
    expect(typing.text).toBe("bo");
    expect(serialize(typing)).toBe(value);
    expect(derive("", true)).toEqual({ chips: [], text: "", at: 0 });
  });

  it("commits what was typed: several at once, cleaned like a paste, a duplicate not twice, what isn't an address kept", () => {
    let s = derive("Ana <ana@x.io>", true);
    s = commit({ ...s, text: "bob@y.io carla@z.io" }).state;
    expect(emailsOf(s)).toEqual(["ana@x.io", "bob@y.io", "carla@z.io"]);
    const dup = commit({ ...s, text: "ANA@x.io" });
    expect(dup.added).toEqual([]);
    expect(emailsOf(dup.state)).toEqual(["ana@x.io", "bob@y.io", "carla@z.io"]);
    const smart = commit({ ...s, text: "“Dan” <dan@w.io>" }).state;
    expect(smart.chips.at(-1)!.address).toEqual({ name: "Dan", email: "dan@w.io" });
    const bad = commit({ ...s, text: "esto no es un correo" }).state;
    expect(bad.chips.at(-1)!.valid).toBe(false);
    expect(firstInvalid(serialize(bad))).toBe("esto no es un correo");
  });

  it("an invalid chip round-trips as itself through the draft's text, never as something sendable (Codex review 2)", () => {
    const s = commit({ ...EMPTY, text: '"a@x.com, b@x.com"' }).state;
    expect(s.chips).toHaveLength(1);
    expect(s.chips[0]!.valid).toBe(false);
    const back = reread(insert(s, [{ name: "Ana", email: "ana@x.io" }]).state);
    expect(back.chips.map((c) => [c.address.email, c.valid])).toEqual([
      ["a@x.com, b@x.com", false],
      ["ana@x.io", true],
    ]);
    expect(validRecipients(serialize(back)).map((a) => a.email)).toEqual(["ana@x.io"]);
  });

  it("insert: at the commit place, without what this field or the others have", () => {
    const s = derive("a@x.io, c@x.io", false);
    const r = insert({ ...s, at: 1 }, [{ name: "B", email: "b@x.io" }, { name: "", email: "A@X.IO" }, { name: "", email: "d@x.io" }], ["d@x.io"]);
    expect(emailsOf(r.state)).toEqual(["a@x.io", "b@x.io", "c@x.io"]);
    expect(r.added.map((a) => a.email)).toEqual(["b@x.io"]);
  });

  it("remove and edit: an edited chip turns into text and goes back to its place", () => {
    const s = derive("a@x.io, Bob <b@x.io>, c@x.io", false);
    const [a, b] = s.chips;
    expect(emailsOf(remove(s, new Set([a!.key])))).toEqual(["b@x.io", "c@x.io"]);
    const editing = edit(s, b!.key);
    expect(editing).toMatchObject({ text: "Bob <b@x.io>", at: 1 });
    expect(emailsOf(editing)).toEqual(["a@x.io", "c@x.io"]);
    const back = commit({ ...editing, text: "Bobby <b@x.io>" }).state;
    expect(back.chips.map((c) => c.address.name || c.address.email)).toEqual(["a@x.io", "Bobby", "c@x.io"]);
    expect(back.at).toBe(3);
  });

  it("labels, names for screen readers, the no-reply hint", () => {
    const [named, bare, noreply] = derive("Björn Peña <bjorn.pena@acme.studio>, ana@x.io, no-reply@shop.com", false).chips;
    expect([chipLabel(named!), chipName(named!)]).toEqual(["Björn Peña", "Björn Peña, bjorn.pena@acme.studio"]);
    expect([chipLabel(bare!), chipName(bare!)]).toEqual(["ana@x.io", "ana@x.io"]);
    expect([chipNoReply(named!), chipNoReply(noreply!)]).toEqual([false, true]);
  });

  it("200 recipients read, commit and write in linear time", () => {
    const value = Array.from({ length: 2000 }, (_, i) => `Persona ${i} <p${i}@x.io>`).join(", ");
    const started = performance.now();
    const s = derive(value, true);
    const next = commit({ ...s, text: "new@x.io" }).state;
    expect(serialize(next).length).toBeGreaterThan(value.length);
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe("unclosed (plan 383)", () => {
  it("is an open quote or bracket at the end: a separator typed there belongs to the entry", () => {
    expect(unclosed('"Pérez')).toBe(true);
    expect(unclosed('"Pérez, Luis" <l@y')).toBe(true);
    expect(unclosed('"Pérez, Luis" <l@y.com>')).toBe(false);
    expect(unclosed('"a \\" b')).toBe(true);
    expect(unclosed("ana@x.io")).toBe(false);
    // brackets inside a closed name are the name's; an escaped backslash before a quote closes it (Neon's review, 9)
    expect(unclosed('"A < B" <a@b.io>')).toBe(false);
    expect(unclosed('"A < B" <a@b')).toBe(true);
    expect(unclosed('"a\\\\" <a@b.io>')).toBe(false);
    expect(unclosed("")).toBe(false);
  });
});

describe("Astra's review of the chips (plan 383)", () => {
  it("a chip opened for editing keeps its own entry in the draft until it's changed (2)", () => {
    const s = commit({ ...EMPTY, text: '"a@example.com, b@example.com"' }).state;
    const editing = edit(s, s.chips[0]!.key);
    expect(editing.text).toBe("a@example.com, b@example.com");
    // the draft, and so Send, still see one entry that isn't an address
    expect(serialize(editing)).toBe('"a@example.com, b@example.com"');
    expect(validRecipients(serialize(editing))).toEqual([]);
    expect(firstInvalid(serialize(editing))).toBe("a@example.com, b@example.com");
    const back = commit(editing).state;
    expect(back.chips.map((c) => [c.address.email, c.valid])).toEqual([["a@example.com, b@example.com", false]]);
    // changed, it's what was typed
    expect(serialize({ ...editing, text: "a@example.com" })).toBe("a@example.com");
  });

  it("a chip is its address as the draft keeps it: an invisible character never makes it look wrong yet send (4)", () => {
    const s = commit({ ...EMPTY, text: "ana@exa​mple.com" }).state;
    const c = s.chips[0]!;
    expect([c.address.email, c.valid, chipName(c)]).toEqual(["ana@example.com", true, "ana@example.com"]);
    expect(serialize(s)).toBe("ana@example.com");
    expect(firstInvalid(serialize(s))).toBeNull();
    // and it's the same person as the one without it
    expect(insert(EMPTY, [{ name: "", email: "ana@exa​mple.com" }], ["ana@example.com"]).added).toEqual([]);
  });

  it("editing commits what's typed against the draft's other fields (3)", () => {
    const s = { ...derive("c@x.io", false), text: "bob@y.io" };
    const editing = edit(s, s.chips[0]!.key, ["bob@y.io"]);
    expect(editing.chips).toEqual([]);
    expect(serialize(editing)).toBe("c@x.io");
  });
});

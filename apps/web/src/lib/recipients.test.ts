/**
 * Recipient fields (plan 18): the token at the caret, an accepted suggestion
 * in its place (written so it parses back as one recipient), pasted lists,
 * and the highlight of what was typed. The chips' model is tested in
 * @terno/client (recipient-field.test.ts).
 */
import { fold } from "@terno/store/fold";
import { describe, expect, it } from "vitest";
import { emailsIn, highlight, pastedAddresses, tokenAt } from "./recipients";

describe("the token at the caret", () => {
  it("is the address being typed, between separators outside quotes and brackets", () => {
    const text = '"Pérez, Luis" <l@y.com>, an';
    expect(tokenAt(text, text.length)).toEqual({ start: 24, end: text.length, query: "an" });
    // a chosen recipient: nothing to complete
    expect(tokenAt(text, 5).query).toBe("");
    expect(tokenAt("ana@x.io; bo, cy", 11)).toEqual({ start: 9, end: 12, query: "bo" });
    expect(tokenAt("", 0).query).toBe("");
  });
});

describe("the field's text", () => {
  it("emailsIn lists the addresses of a field, lowercased", () => {
    expect(emailsIn('Ana <ANA@x.io>, "B, C" <b@y.io>, unfinished')).toEqual(["ana@x.io", "b@y.io"]);
  });
});

describe("pasting a list", () => {
  it("parses separators, newlines, mailto: and Name <addr>, and leaves an ordinary paste alone", () => {
    expect(pastedAddresses("ana@x.io; Bob <bob@y.io>\nmailto:carla@z.io")).toEqual([
      { name: "", email: "ana@x.io" },
      { name: "Bob", email: "bob@y.io" },
      { name: "", email: "carla@z.io" },
    ]);
    expect(pastedAddresses("Bob Stone <bob@stone.io>")).toEqual([{ name: "Bob Stone", email: "bob@stone.io" }]);
    expect(pastedAddresses("Ana López")).toBeNull();
    expect(pastedAddresses("ana@x.io")).toBeNull();
    expect(pastedAddresses("not, addresses")).toBeNull();
  });

  it("keeps what isn't an address beside what is (Codex review 8): two recipients, Bob's to fix", () => {
    expect(pastedAddresses("ana@example.com; bob@")).toEqual([
      { name: "", email: "ana@example.com" },
      { name: "", email: "bob@" },
    ]);
  });
});

describe("highlight", () => {
  it("marks word starts that match what was typed, ignoring case and diacritics", () => {
    expect(highlight("Ana Martínez", "mart", fold)).toEqual([
      { text: "Ana ", match: false },
      { text: "Mart", match: true },
      { text: "ínez", match: false },
    ]);
    expect(highlight("José Núñez", "nun", fold)).toEqual([
      { text: "José ", match: false },
      { text: "Núñ", match: true },
      { text: "ez", match: false },
    ]);
    expect(highlight("ana.martinez@acme.studio", "acme", fold).find((r) => r.match)?.text).toBe("acme");
    expect(highlight("Banana", "ana", fold)).toEqual([{ text: "Banana", match: false }]);
  });
});

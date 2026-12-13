import { schema } from "@terno/richtext";
import { describe, expect, it } from "vitest";
import { bodyText, unquotedText } from "./body-text";

const { nodes } = schema;
const p = (text: string) => nodes.paragraph.create(null, text ? schema.text(text) : null);

describe("the body's own words (plan 433)", () => {
  it("leave out what's inside a quote, nested ones too", () => {
    const doc = nodes.doc.create(null, [
      p("Thanks"),
      nodes.blockquote.create(null, [p("See attached."), nodes.blockquote.create(null, [p("Attached is the deck")])]),
      p("Talk soon"),
    ]);
    const b = bodyText(doc);
    expect(b.text).toContain("See attached.");
    expect(unquotedText(b)).toBe("Thanks\nTalk soon");
  });
});

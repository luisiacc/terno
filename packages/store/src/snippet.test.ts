import { describe, expect, it } from "vitest";
import { cleanSnippetLine, makeSnippet, prepareBodySnippet } from "./snippet";

/** The definition: every unquoted line, whitespace collapsed, cut at 200 characters with an ellipsis. */
function reference(text: string | null): string {
  if (!text) return "";
  const collapsed = text.split("\n").filter((line) => !line.trimStart().startsWith(">")).join(" ").replace(/\s+/g, " ").trim();
  return collapsed.length > 200 ? `${collapsed.slice(0, 199)}…` : collapsed;
}

it("makeSnippet reads only what the snippet needs and matches its definition", () => {
  let seed = 5;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pieces = ["hola", "  ", "\n", "\n> citado", "\n   > también citado", "\t", "\r\n", "reunión", "😀", " ", "x".repeat(50), ">", "\n\n", "fin."];
  for (let i = 0; i < 3000; i++) {
    let text = "";
    const n = Math.floor(rand() * 120);
    for (let j = 0; j < n; j++) text += pieces[Math.floor(rand() * pieces.length)];
    expect(makeSnippet(text), JSON.stringify(text)).toBe(reference(text));
  }
  for (const edge of ["", "\n", ">", " \n ", "a".repeat(199), "a".repeat(200), "a".repeat(201), `${"a ".repeat(100)}\n${"b".repeat(400)}`, `${" ".repeat(900)}x`]) {
    expect(makeSnippet(edge)).toBe(reference(edge));
  }
  expect(makeSnippet(null)).toBe("");
});

// plan 394: previews without the markup a plain part carries
describe("a clean preview", () => {
  it("keeps a Markdown link's words, drops bare and bracketed URLs and what they leave", () => {
    expect(makeSnippet("Read [our new guide](https://acme.example/guide?utm=x) today.\nOr visit <https://acme.example> now.")).toBe("Read our new guide today. Or visit now.");
    expect(makeSnippet("![Acme logo](https://acme.example/logo.png)\nHello https://acme.example/a?b=c (https://acme.example) and www.acme.example/x")).toBe("Acme logo Hello and");
    expect(makeSnippet('[Unsubscribe](https://acme.example/u "Leave the list")')).toBe("Unsubscribe");
  });

  it("strips leftover tags and comments, decodes entities", () => {
    expect(makeSnippet("<b>Big</b> news &amp; more&nbsp;&mdash; caf&#233; &#x2713; <br/><!-- hidden -->\n</td></tr>")).toBe("Big news & more — café ✓");
    expect(makeSnippet("Price &unknownentity; here")).toBe("Price here");
    // an address in brackets and a comparison are text
    expect(makeSnippet("From Ana <ana@acme.example>: is 3 < 5 > 2?")).toBe("From Ana <ana@acme.example>: is 3 < 5 > 2?");
  });

  it("drops heading marks and lines of only marks or rules", () => {
    expect(makeSnippet("#\n## This week\n###\n---\nThe news.\n====\n#1 rule: kindness")).toBe("This week The news. #1 rule: kindness");
  });

  it("reads a line past a long run of spaces (Codex review), and only so much of one line", () => {
    expect(makeSnippet(`${" ".repeat(9000)}Hello`)).toBe("Hello");
    expect(makeSnippet(`${"\n".repeat(100_000)}Hello`)).toBe("Hello");
    expect(cleanSnippetLine("x".repeat(20_000))).toHaveLength(8192);
  });

  // Codex code review
  it("keeps a balanced target's words; a broken link is text", () => {
    expect(makeSnippet("[guide](https://acme.example/a_(b)) now")).toBe("guide now");
    // (round 2) a bracketed target, and one padded with spaces
    expect(makeSnippet("[Docs](<https://acme.example/d>) now")).toBe("Docs now");
    expect(makeSnippet("[Docs]( https://acme.example/d ) now")).toBe("Docs now");
    // (a target with spaces isn't one: the text stays, read at once; its time is the ingest gates' to watch)
    expect(makeSnippet(`[x](${" ".repeat(8000)}X(`)).toBe("[x]( X(");
  });

  it("returns once the preview is full, mid-way through a very long line", async () => {
    let yields = 0;
    const text = "The report is ready. ".repeat(12) + "x".repeat(32768 * 128);
    expect(await prepareBodySnippet(text, async () => void yields++)).toBe(makeSnippet(text));
    expect(yields).toBeLessThanOrEqual(1);
  });

  it("is the same read from parts as from the whole text", async () => {
    const text = "> quoted\n# News\nRead [the guide](https://acme.example/g).\n<p>Hi&amp;bye</p>\n" + "word ".repeat(80);
    for (const size of [1, 3, 7, 64, 10_000]) {
      const parts: string[] = [];
      for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
      expect(await prepareBodySnippet(null, async () => {}, parts)).toBe(makeSnippet(text));
    }
    expect(await prepareBodySnippet(text, async () => {})).toBe(makeSnippet(text));
  });
});

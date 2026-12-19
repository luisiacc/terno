import { describe, expect, it } from "vitest";
import { answerBlocks, boldParts, citationRuns, linkParts, markedSentences, unlinkedClaims } from "./ask-citations";

describe("an answer's citations keep to their words (plan 161)", () => {
  it("binds a marker to the word before it and the punctuation after, the model's space gone", () => {
    expect(citationRuns("Isabella asks you to look into it [1]. Isabella Rivera raised the same on 14 July [2].")).toEqual([
      { text: "Isabella asks you to look into " },
      { lead: "it", cites: [1], trail: "." },
      { text: " Isabella Rivera raised the same on 14 " },
      { lead: "July", cites: [2], trail: "." },
    ]);
  });

  it("takes a stray space before the punctuation, and closing quotes and brackets with it", () => {
    expect(citationRuns("It renews [1] .")).toEqual([{ text: "It " }, { lead: "renews", cites: [1], trail: "." }]);
    expect(citationRuns("“late” [1]”), then")).toEqual([{ lead: "“late”", cites: [1], trail: "”)," }, { text: " then" }]);
  });

  it("markers side by side share one run; one at the start has no word", () => {
    expect(citationRuns("Both said so [1][2] [3].")).toEqual([{ text: "Both said " }, { lead: "so", cites: [1, 2, 3], trail: "." }]);
    expect(citationRuns("[1] First.")).toEqual([{ lead: "", cites: [1], trail: "" }, { text: " First." }]);
    expect(citationRuns("No citations here.")).toEqual([{ text: "No citations here." }]);
  });
});

describe("plan 162 (after ai162-r04): an answer's lists and bold", () => {
  it("reads '- ' and '1. ' lines as lists, the rest as paragraphs split by a blank line", () => {
    expect(answerBlocks("Three wrote:\n- Isabella Cruz, on 18 October [2]\n- Isabella Rivera [3]\n\nThat's all.")).toEqual([
      { kind: "p", text: "Three wrote:" },
      { kind: "ul", items: ["Isabella Cruz, on 18 October [2]", "Isabella Rivera [3]"] },
      { kind: "p", text: "That's all." },
    ]);
    expect(answerBlocks("1. First [1]\n2) Second")).toEqual([{ kind: "ol", items: ["First [1]", "Second"] }]);
    // a hyphen inside a sentence is a hyphen
    expect(answerBlocks("A well-known - and old - sender")).toEqual([{ kind: "p", text: "A well-known - and old - sender" }]);
  });
  it("reads **bold** and nothing else; a lone ** is dropped", () => {
    expect(boldParts("Paid **USD 200** [1] on *Friday*")).toEqual([{ text: "Paid ", bold: false }, { text: "USD 200", bold: true }, { text: " [1] on *Friday*", bold: false }]);
    expect(boldParts("odd ** marker")).toEqual([{ text: "odd  marker", bold: false }]);
  });
});

describe("claims no source backs (plan 162; the phone's, Astra's review of plan 380 steps 5 and 6, 2)", () => {
  const answer = "Your flight leaves on Monday at 9 [1]. The hotel is booked for three nights. Thanks!";
  it("are marked when an answer holds one, never in a stopped answer", () => {
    expect(unlinkedClaims({ answer, status: "answered" })).toBe(true);
    expect(unlinkedClaims({ answer, status: "stopped" })).toBe(false);
    expect(unlinkedClaims({ answer: "Your flight leaves on Monday at 9 [1].", status: "answered" })).toBe(false);
  });

  it("each sentence says whether it's one, only where the answer's are marked", () => {
    expect(markedSentences(answer, true)).toEqual([
      { text: "Your flight leaves on Monday at 9 [1]. ", unlinked: false },
      { text: "The hotel is booked for three nights. ", unlinked: true },
      { text: "Thanks!", unlinked: false },
    ]);
    expect(markedSentences(answer, false).some((s) => s.unlinked)).toBe(false);
  });
});

describe("an answer's web links (plan 499)", () => {
  const hrefs = (text: string, links?: readonly string[]) => linkParts(text, links).flatMap((p) => p.href ?? []);

  it("links what's in the mail, the words around it as they were; an email address stays words", () => {
    expect(linkParts("Pay at https://a.test/x, or www.b.test. Ask ana@c.test", ["https://a.test/x", "https://www.b.test"])).toEqual([
      { text: "Pay at ", href: null },
      { text: "https://a.test/x", href: "https://a.test/x" },
      { text: ", or ", href: null },
      { text: "www.b.test", href: "https://www.b.test" },
      { text: ". Ask ana@c.test", href: null },
    ]);
  });

  it("only exactly that: not more of it, less of it, its other case, or a mark the mail's didn't have (Codex review)", () => {
    const links = ["https://a.test/pay/April"];
    for (const other of ["https://a.test/pay", "https://a.test/pay/april", "https://a.test/pay/April*", "https://a.test/pay/April'code", "https://a.test/pay/April/code", "https://evil.test", "www.a.test"]) expect(hrefs(`See ${other} now`, links), other).toEqual([]);
    expect(hrefs("_https://evil.test/report_", links)).toEqual([]);
    expect(hrefs("https://a.test/payment or https://a.test/pay/April", links)).toEqual(links);
  });

  it("an answer with none checked has none: stopped, or from before", () => {
    expect(linkParts("https://a.test", undefined)).toEqual([{ text: "https://a.test", href: null }]);
  });
});

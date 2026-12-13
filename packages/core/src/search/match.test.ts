import { describe, expect, it } from "vitest";
import { bodyFocus, matchExcerpt, matchFocus, matchParts, phraseFinder, rowExplains, rowMatchOf, senderParts, senderSearched, unshownNeedles } from "./match";

const hits = (text: string, needles: Parameters<typeof matchParts>[1]) => matchParts(text, needles)?.filter((p) => p.hit).map((p) => p.text) ?? [];

describe("rowMatchOf", () => {
  it("marks free text everywhere, a field only in its place, and never what's negated", () => {
    const m = rowMatchOf("pago from:ana subject:recibo -spam to:bob")!;
    expect(m.from.map((n) => n.words)).toEqual([["pago"], ["ana"]]);
    expect(m.subject.map((n) => n.words)).toEqual([["pago"], ["recibo"]]);
    expect(m.body.map((n) => n.words)).toEqual([["pago"]]);
  });

  it("has nothing to mark for what no row shows", () => {
    expect(rowMatchOf("is:unread has:attachment in:all")).toBeNull();
    expect(rowMatchOf("-pago")).toBeNull();
  });
});

describe("a searched address (plan 428)", () => {
  it("a pasted address marks the whole sender line, whether it shows the name or the address", () => {
    const m = rowMatchOf("Ana@Example.com ")!;
    expect(m.addresses).toEqual([{ value: "ana@example.com", prefix: false }]);
    expect(senderSearched(m, "ana@example.com")).toBe(true);
    expect(senderParts(m, "Ana Ruiz", "ANA@example.com")).toEqual([{ text: "Ana Ruiz", hit: true }]);
    // a thread it's on as a recipient: the sender isn't the match
    expect(senderParts(m, "Bob", "bob@example.com")).toBeNull();
  });

  it("the address being typed marks the senders it starts, and a finished one only its own", () => {
    const typing = rowMatchOf("ana@exa")!;
    expect(senderSearched(typing, "ana@example.com")).toBe(true);
    expect(senderSearched(typing, "anabel@example.com")).toBe(false);
    expect(senderSearched(rowMatchOf("ana@example.com pago")!, "ana@example.com.mx")).toBe(false);
  });

  it("from: a whole address marks its sender line too, and never the address's pieces in other names", () => {
    const m = rowMatchOf("from:Ana@Example.com ")!;
    expect(m.from).toEqual([]);
    expect(senderParts(m, "Ana Ruiz", "ana@example.com")).toEqual([{ text: "Ana Ruiz", hit: true }]);
    expect(senderParts(m, "Example Ltd", "news@example.com")).toBeNull();
  });

  it("several pasted addresses are any of them; the words still mark as before", () => {
    const m = rowMatchOf("ana@x.test, bob@y.test pago ")!;
    expect(senderSearched(m, "bob@y.test")).toBe(true);
    expect(senderParts(m, "Pago Ltd", "carl@z.test")?.filter((p) => p.hit).map((p) => p.text)).toEqual(["Pago"]);
  });

  it("an address alone is something to mark, and leaves the body nothing to look for", () => {
    const m = rowMatchOf("ana@example.com ")!;
    expect(m.body).toEqual([]);
    expect(rowExplains(m, ["Ana", "Hola", ""])).toBe(true);
  });
});

describe("matchParts", () => {
  const body = (q: string) => rowMatchOf(q)!.body;

  it("finds through case and accents, and keeps the mail's own spelling", () => {
    expect(hits("La REUNIÓN de hoy", body("reunion "))).toEqual(["REUNIÓN"]);
    // decomposed mail reads the same
    expect(hits("La reunión de hoy", body("reunion "))).toEqual(["reunión"]);
  });

  it("whole words, except the one being typed, of which only what's typed", () => {
    expect(hits("pagos y pago", body("pago "))).toEqual(["pago"]);
    expect(hits("pagos y apagón", body("pag"))).toEqual(["pag"]);
    expect(matchParts("pagos", body("pag"))).toEqual([{ text: "pag", hit: true }, { text: "os", hit: false }]);
  });

  it("a phrase is its words side by side", () => {
    expect(hits("el pago final, final pago", body('"pago final"'))).toEqual(["pago final"]);
  });

  it("any of a comma's words, overlaps merged, in order", () => {
    const n = body("pago,factura ");
    expect(hits("factura y pago", n)).toEqual(["factura", "pago"]);
    expect(hits("pago pago", [...n, ...n])).toEqual(["pago", "pago"]);
  });

  it("nothing found is nothing to cut", () => {
    expect(matchParts("hola", body("pago "))).toBeNull();
    expect(matchParts("", body("pago "))).toBeNull();
    expect(matchParts("hola", [])).toBeNull();
  });
});

describe("rowExplains", () => {
  it("every term must show on the row; one of a comma's words is enough", () => {
    const both = rowMatchOf("pago factura ")!;
    expect(rowExplains(both, ["Ana", "El pago", "de la factura"])).toBe(true);
    expect(rowExplains(both, ["Ana", "El pago", "de hoy"])).toBe(false);
    expect(rowExplains(rowMatchOf("pago,factura ")!, ["Ana", "El pago", "de hoy"])).toBe(true);
    // a field's own term asks for no excerpt: the engines found it where it shows, or where no row shows it
    expect(rowExplains(rowMatchOf("from:ana ")!, ["Bob", "Hola", ""])).toBe(true);
  });
});

describe("unshownNeedles (plan 428)", () => {
  it("only the terms the row's own words don't show, a comma's group as one", () => {
    const m = rowMatchOf("invoice overdue ")!;
    expect(unshownNeedles(m, ["Ana", "Your invoice", "Hi there"]).map((n) => n.words)).toEqual([["overdue"]]);
    expect(unshownNeedles(m, ["Ana", "Invoice overdue", ""])).toEqual([]);
    expect(unshownNeedles(rowMatchOf("pago,factura overdue ")!, ["Ana", "El pago", ""]).map((n) => n.words)).toEqual([["overdue"]]);
    expect(unshownNeedles(rowMatchOf("pago,factura ")!, ["Ana", "Hola", ""]).map((n) => n.words)).toEqual([["pago"], ["factura"]]);
  });
});

describe("bodyFocus (plan 428)", () => {
  it("cuts the line near what the sender and subject don't show; near any match when they show it all", () => {
    const m = rowMatchOf("invoice overdue ")!;
    const line = "The invoice for March, sent a while back to the whole team, is now overdue.";
    expect(bodyFocus(line, m, ["Ana", "Your invoice"], 12)).toBe("…is now overdue.");
    expect(bodyFocus(line, m, ["Ana", "Hola"], 12)).toBe(line);
    expect(bodyFocus(line, m, ["Ana", "Invoice overdue"], 12)).toBe(line);
  });
});

describe("matchExcerpt", () => {
  const body = (q: string) => rowMatchOf(q)!.body;

  it("the sentence the match is in", () => {
    expect(matchExcerpt("Hola Luis. Falta el pago de mayo. Saludos.", body("pago "))).toBe("Falta el pago de mayo.");
    expect(matchExcerpt("Primera línea\nFalta el pago\nÚltima", body("pago "))).toBe("Falta el pago");
  });

  it("a match deep in a very long sentence keeps what's near it", () => {
    const out = matchExcerpt(`${"una cosa y otra ".repeat(30)}falta el pago de mayo.`, body("pago "))!;
    expect(out.startsWith("…")).toBe(true);
    expect(out.endsWith("el pago de mayo.")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(181);
  });

  it("keeps a long sentence short, the match in it", () => {
    const out = matchExcerpt(`Falta el pago ${"y otra cosa más ".repeat(40)}fin.`, body("pago "))!;
    expect(out.length).toBeLessThanOrEqual(181);
    expect(out.endsWith("…")).toBe(true);
    expect(out).toContain("pago");
  });

  it("no match, no excerpt", () => {
    expect(matchExcerpt("Hola", body("pago "))).toBeNull();
  });
});

describe("matchFocus", () => {
  const body = (q: string) => rowMatchOf(q)!.body;

  it("brings the match to the start of a short row, at a word", () => {
    const out = matchFocus("Qué tal Luis, hubo un problema con el pago de mayo", body("pago "), 12);
    expect(out).toBe("…con el pago de mayo");
  });

  it("leaves alone a line whose match already shows, or that has none", () => {
    expect(matchFocus("Falta el pago", body("pago "), 12)).toBe("Falta el pago");
    expect(matchFocus("Una línea bastante larga sin nada", body("pago "), 12)).toBe("Una línea bastante larga sin nada");
  });
});

describe("phraseFinder (plan 317)", () => {
  const found = (phrase: string, text: string) => phraseFinder(phrase)?.(text)?.filter((p) => p.hit).map((p) => p.text) ?? [];

  it("finds a phrase anywhere in a word, whatever its case or accents", () => {
    expect(found("puncture", "Free Acupuncture CEUs")).toEqual(["puncture"]);
    expect(found("ceu", "2 CA and 2 NCBAHM CEUs")).toEqual(["CEU"]);
    expect(found("cafe", "Un Café, otro CAFÉ")).toEqual(["Café", "CAFÉ"]);
    expect(found("CAFÉ", "un cafe")).toEqual(["cafe"]);
  });

  it("reads punctuation as written and a run of spaces as any whitespace", () => {
    expect(found("$425", "a $425 value")).toEqual(["$425"]);
    expect(found("12/3/26", "Expires 12/3/26 at 11:59 PM")).toEqual(["12/3/26"]);
    expect(found("(a", "(a $425 value)")).toEqual(["(a"]);
    expect(found("black  friday", "Black\u00a0Friday and black\nfriday")).toEqual(["Black\u00a0Friday", "black\nfriday"]);
  });

  it("keeps the text whole around its matches, offsets in the text's own characters", () => {
    // İ folds to two characters: a match on its first takes the whole letter
    expect(phraseFinder("i")!("İzmir")).toEqual([
      { text: "İ", hit: true },
      { text: "zm", hit: false },
      { text: "i", hit: true },
      { text: "r", hit: false },
    ]);
    expect(phraseFinder("é")!("cafe\u0301")!.map((p) => p.text).join("")).toBe("café");
  });

  it("cuts a huge text at a thousand matches, the rest kept as it is", () => {
    const parts = phraseFinder("a")!("a".repeat(400_000))!;
    expect(parts.filter((p) => p.hit)).toHaveLength(1000);
    expect(parts.map((p) => p.text).join("")).toHaveLength(400_000);
  });

  it("has nothing to find for an empty phrase, and nothing in a text without it", () => {
    expect(phraseFinder("   ")).toBeNull();
    expect(phraseFinder("")).toBeNull();
    expect(phraseFinder("longer than the text")!("short")).toBeNull();
    expect(phraseFinder("x")!("")).toBeNull();
  });
});

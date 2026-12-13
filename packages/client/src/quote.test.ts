import { describe, expect, it } from "vitest";
import { quoteHoldsHistory, splitTextQuote } from "./quote";

describe("trailing quoted history in plain text", () => {
  it("splits a reply from the quoted history under it, with its attribution line", () => {
    const text = "Perfecto, lo vemos el jueves.\n\nSaludos.\n\nEl mar, 20 oct 2026 a las 10:12, Yuki <yuki@acme.studio> escribió:\n> ¿Lo vemos el jueves?\n>\n> Yuki";
    expect(splitTextQuote(text)).toEqual({
      main: "Perfecto, lo vemos el jueves.\n\nSaludos.",
      quoted: "El mar, 20 oct 2026 a las 10:12, Yuki <yuki@acme.studio> escribió:\n> ¿Lo vemos el jueves?\n>\n> Yuki",
    });
  });

  it("takes an attribution Gmail wrapped onto two lines", () => {
    const text = "Va.\n\nOn Tue, Oct 20, 2026 at 10:12 AM Yuki Gutiérrez <\nyuki@acme.studio> wrote:\n> hola";
    expect(splitTextQuote(text).main).toBe("Va.");
  });

  it("keeps an inline reply whole: answers between quotes are not history", () => {
    const text = "> ¿Cuál es el presupuesto?\n$40,000 MXN.\n\n> ¿Y la fecha?\nEl 3 de noviembre.\n\n> Gracias\n> Yuki";
    expect(splitTextQuote(text)).toEqual({ main: text, quoted: "" });
  });

  it("folds Outlook's plain-text history from its rule", () => {
    const text = "Recibido, gracias.\n\n________________________________\nDe: Ana Ruiz <ana@x.mx>\nEnviado: lunes\n\nTexto anterior";
    expect(splitTextQuote(text)).toEqual({ main: "Recibido, gracias.", quoted: "________________________________\nDe: Ana Ruiz <ana@x.mx>\nEnviado: lunes\n\nTexto anterior" });
    expect(splitTextQuote("Ok\n-----Original Message-----\nFrom: a@b.c\nhola").main).toBe("Ok");
  });

  it("leaves text without history, or with nothing but history, as it is", () => {
    expect(splitTextQuote("Hola\n\nSin citas.")).toEqual({ main: "Hola\n\nSin citas.", quoted: "" });
    expect(splitTextQuote("> todo citado\n> aquí")).toEqual({ main: "> todo citado\n> aquí", quoted: "" });
    expect(splitTextQuote("Una línea que dice: escribió:")).toEqual({ main: "Una línea que dice: escribió:", quoted: "" });
  });

  // plan 394: more languages, and the dashed attribution
  it("folds history under an Italian, Portuguese or Dutch attribution, and the dashed form", () => {
    for (const line of [
      "Il giorno lun 3 nov 2026 alle ore 10:02 Ana Ruiz <ana@x.it> ha scritto:",
      "Em seg., 3 de nov. de 2026 às 10:02, Ana Ruiz <ana@x.pt> escreveu:",
      "Op ma 3 nov 2026 om 10:02 schreef Ana Ruiz <ana@x.nl>:",
      "Am Mo., 3. Nov. 2026 um 10:02 Uhr schrieb Ana Ruiz <ana@x.de>:",
      "---- On Mon, 03 Nov 2026 10:02:00 +0100 Ana Ruiz <ana@x.com> wrote ----",
    ]) expect(splitTextQuote(`Va bene.\n\n${line}\n> la domanda`), line).toEqual({ main: "Va bene.", quoted: `${line}\n> la domanda` });
  });

  it("takes a wrapped Italian, Portuguese or Dutch attribution's first line too", () => {
    expect(splitTextQuote("Ok.\n\nIl giorno lun 3 nov 2026 alle ore 10:02 Ana Ruiz <\nana@x.it> ha scritto:\n> ciao").main).toBe("Ok.");
    expect(splitTextQuote("Ok.\n\nOp ma 3 nov 2026 om 10:02 schreef Ana Ruiz\n<ana@x.nl>:\n> hoi").main).toBe("Ok.");
  });

  it("folds the rule-and-header history in Italian, Portuguese and Dutch", () => {
    for (const [rule, from] of [["-----Messaggio originale-----", "Da: Ana <ana@x.it>"], ["-----Mensagem original-----", "De: Ana <ana@x.pt>"], ["-----Oorspronkelijk bericht-----", "Van: Ana <ana@x.nl>"]]) {
      expect(splitTextQuote(`Ok.\n\n${rule}\n${from}\nTesto`).main, rule).toBe("Ok.");
    }
  });
});

describe("quoteHoldsHistory (plan 433, rating round 2)", () => {
  const head = "On Mon, Dec 7, 2026 at 9:00 AM, Ana wrote:";
  it("one message quoted: no", () => {
    expect(quoteHoldsHistory(`${head}\n> Here's the plan for Thursday.\n>\n> Ana`)).toBe(false);
  });
  it("its own quote below it: yes", () => {
    expect(quoteHoldsHistory(`${head}\n> Sounds good.\n>\n> On Sun, Ben wrote:\n>> Thursday?`)).toBe(true);
  });
  it("an Outlook header and what follows: yes", () => {
    expect(quoteHoldsHistory(`${head}\n> Sounds good.\n>\n> ________________________________\n> From: Ben Ito <ben@x.example>\n> Sent: Sunday\n> Thursday?`)).toBe(true);
  });
  it("nothing quoted: no", () => {
    expect(quoteHoldsHistory("")).toBe(false);
  });
});

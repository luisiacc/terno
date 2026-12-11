import { CODE_NOT_LABELS, CODE_NOT_WORDS, CODE_WORDS, LOCALE_IDS } from "@terno/i18n";
import { describe, expect, it } from "vitest";
import { CODE_MAX_AGE, codeFresh, findCode, namesCode } from "./codes";

const text = (body: string, subject = "Hello") => findCode(subject, body);

describe("verification codes (plan 72)", () => {
  it("finds six digits next to a word that announces them, in English and Spanish", () => {
    expect(text("Your verification code is 482913.")).toBe("482913");
    expect(text("Code: 482913")).toBe("482913");
    expect(text("Use 482913 as your passcode")).toBe("482913");
    expect(text("Your OTP is 482913")).toBe("482913");
    expect(text("Tu código de verificación es 482913")).toBe("482913");
    expect(text("TU CÓDIGO: 482913")).toBe("482913");
    expect(text("Tu codigo es 482913")).toBe("482913");
    expect(text("Ingresa tu clave de verificación 482913")).toBe("482913");
    expect(text("Your code is\n\n482913\n\nIt expires in 10 minutes.")).toBe("482913");
  });

  it("reads codes split 3+3 or one digit per box, and gives them back without separators", () => {
    expect(text("Your code: 482 913")).toBe("482913");
    expect(text("Your code: 482-913")).toBe("482913");
    expect(text("Your code: 0 4 8 2 9 1")).toBe("048291");
  });

  it("keeps leading zeros", () => {
    expect(text("code 012345")).toBe("012345");
  });

  it("looks at the subject first", () => {
    expect(findCode("482913 is your Instagram code", "Someone tried code 111222 earlier")).toBe("482913");
    expect(findCode("Your sign-in code", "Hi,\n\nEnter 482913 to continue.\n\nThanks")).toBe("482913");
    // a subject that announces a code still needs exactly one candidate in the body
    expect(findCode("Your sign-in code", "Enter 482913 or 555111")).toBeNull();
  });

  it("takes the code closest to its word", () => {
    expect(text("Order 777888 shipped. Your security code is 482913.")).toBe("482913");
  });

  it("needs a word that announces it, anywhere in the message (plan 261)", () => {
    expect(text("Your order 482913 has shipped.")).toBeNull();
    expect(text(`code${" lorem".repeat(40)} 482913`)).toBe("482913");
    expect(text("Codes and decoder rings: 482913")).toBeNull();
    expect(text("La clave del éxito: 482913")).toBeNull();
  });

  it("is not fooled by other six-digit numbers", () => {
    expect(text("code 12345")).toBeNull();
    expect(text("code 1234567")).toBeNull();
    expect(text("Promo code: $123456")).toBeNull();
    expect(text("code: 123,456.00")).toBeNull();
    expect(text("code: 12.123456")).toBeNull();
    expect(text("code: 123456.78")).toBeNull();
    expect(text("Call +1 650 253 0000 for your code")).toBeNull();
    expect(text("Your code expires 2026/10/29")).toBeNull();
    expect(text("code: 123456/789")).toBeNull();
    expect(text("code: #123456")).toBeNull();
    expect(text("code: A123456")).toBeNull();
    expect(text("code: 123456A")).toBeNull();
    expect(text("code: 123456%")).toBeNull();
    expect(text("Use code at 12:30:45")).toBeNull();
  });

  it("finds the owner's Microsoft code, deep in a long mail whose subject says nothing of a code (plan 261)", () => {
    const body = [
      "Microsoft",
      "Hello, Ana Pérez",
      "We need to verify your email address.",
      "You are receiving this email because you are in process of signing up for the program.",
      "As part of our ongoing effort to keep your identity and privacy protected, we need to confirm that you provided this email address for contact and verification purposes.",
      "If you did not sign-up for our program using this email address, please disregard this email.",
      "Please verify your email address by entering this code: 391372",
      "Your code will expire after 10 minutes.",
      "Microsoft Corporation\nOne Microsoft Way\nRedmond, WA 98052 USA",
    ].join("\n\n");
    expect(findCode("Action required: Verify your email address", body)).toBe("391372");
  });

  it("ignores an Outlook reply's quoted history, past the snippet too (plan 261, Codex code review)", () => {
    const reply = `${"Thanks, I'm in now and everything looks right. ".repeat(6)}\n\nFrom: Acme <no-reply@acme.test>\nSent: Tuesday, November 24, 2026 2:06 AM\nTo: Ana\nSubject: Your sign-in\n\nYour code is 482913`;
    expect(text(reply)).toBeNull();
    expect(text(reply.replace(/\n/g, " "))).toBeNull();
    expect(text("Listo.\n\nDe: Acme <no-reply@acme.test>\nEnviado el: martes, 24 de noviembre de 2026\nPara: Ana\nAsunto: Acceso\n\nTu código es 482913")).toBeNull();
  });

  it("ignores codes inside links", () => {
    expect(text("Verify: https://example.com/verify?code=482913")).toBeNull();
  });

  it("ignores quoted mail, so a reply never brings an old code back", () => {
    expect(text("Thanks, that worked!\n\nOn Tue, Oct 28, 2026 at 9:00 AM Bank <no-reply@bank.test> wrote:\n> Your code is 482913")).toBeNull();
    expect(text("Thanks!\n> Your code is 482913")).toBeNull();
  });




  // Codex review (plan 72)



  it("doesn't take a code from a reply's or forward's subject", () => {
    expect(findCode("Re: Your verification code 482913", "Thanks, that worked!")).toBeNull();
    expect(findCode("Fwd: Your verification code 482913", "FYI")).toBeNull();
    expect(findCode("RE: Your verification code", "Enter 482913 to continue")).toBeNull();
  });



  it("stays linear on long or hostile text", () => {
    // Codex review round 2: every code against every word was quadratic
    for (const hostile of ["code 123456;".repeat(20_000), " ".repeat(200_000), "1 ".repeat(100_000), `code ${"1 ".repeat(100_000)}`, "<".repeat(200_000)]) {
      const start = performance.now();
      findCode(hostile, hostile);
      expect(performance.now() - start).toBeLessThan(250);
    }
  });

  // Codex review round 4: a list snippet runs the body's lines together
  it("ignores quoted history in a snippet too", () => {
    expect(text("Thanks On Thu, Oct 29, 2026 at 9:00 AM Acme <no-reply@acme.test> wrote: Your code is 111111")).toBeNull();
    expect(text("Gracias El jue, 29 oct 2026 a las 9:00, Acme escribió: Tu código es 111111")).toBeNull();
    expect(text("FYI ---------- Forwarded message --------- Your code is 111111")).toBeNull();
  });

  // plan 394: history in every language the reader folds, and the dashed attribution
  it("ignores history in Italian, Portuguese, Dutch, French and German, and the dashed form", () => {
    for (const reply of [
      "Grazie! Il giorno lun 3 nov 2026 alle ore 10:02 Acme <no-reply@acme.test> ha scritto: Il tuo codice: code 111111",
      "Obrigado! Em seg., 3 de nov. de 2026 às 10:02, Acme <no-reply@acme.test> escreveu: code 111111",
      "Bedankt! Op ma 3 nov 2026 om 10:02 schreef Acme <no-reply@acme.test>: code 111111",
      "Merci ! Le lun. 3 nov. 2026 à 10:02, Acme <no-reply@acme.test> a écrit : code 111111",
      "Danke! Am Mo., 3. Nov. 2026 um 10:02 Uhr schrieb Acme <no-reply@acme.test>: code 111111",
      "Thanks ---- On Mon, 03 Nov 2026 10:02:00 +0100 Acme <no-reply@acme.test> wrote ---- code 111111",
      "Ok\n\nDa: Acme <no-reply@acme.test>\nInviato: lunedì 3 novembre 2026\nOggetto: Accesso\n\ncode 111111",
      "Ok\n\nDe: Acme <no-reply@acme.test>\nEnviada: segunda-feira\nAssunto: Acesso\n\ncode 111111",
      "Ok\n\nVan: Acme <no-reply@acme.test>\nVerzonden: maandag\nOnderwerp: Toegang\n\ncode 111111",
      "Ok -----Messaggio originale----- code 111111",
      // wrapped onto two lines, as the reader folds it (Codex review of the plan)
      "Bedankt!\n\nOp ma 3 nov 2026 om 10:02 schreef Acme\n<no-reply@acme.test>:\n\nJe code: 111111",
      "Thanks!\n\nOn Tue, Oct 20, 2026 at 10:12 AM Acme <\nno-reply@acme.test> wrote:\n\nYour code: 111111",
    ]) expect(text(reply), reply).toBeNull();
  });

  // plan 394: our own audit's false positives
  it("a code word that names something else announces nothing", () => {
    expect(text("Use promo code SAVE20 at checkout. Invoice 482913 attached.")).toBeNull();
    expect(text("Use promo code SAVE20 at checkout. Your total for order 482913 is below.")).toBeNull();
    expect(text("Ship to: Calle 5, postal code 110001, Bogotá")).toBeNull();
    expect(text("Dirección: Calle 5, código postal 110001, Bogotá")).toBeNull();
    expect(text("Your ZIP code 482913 is not served")).toBeNull();
    expect(text("Scan the QR code. Ticket 482913.")).toBeNull();
    expect(text("Gracias por tu compra.\n\nAcme S.A. · Código de conducta · Inscrita en el Registro Mercantil, folio 482913")).toBeNull();
    expect(text("Código de descuento: VERANO. Tu pedido 482913 está en camino.")).toBeNull();
    expect(findCode("Your discount code inside", "Hi,\n\nUse it on 482913 products")).toBeNull();
  });

  it("a number labelled as something else is no code", () => {
    expect(text("Your code is ready. Invoice No. 482913")).toBeNull();
    expect(text("Code of the day. Order number: 482913")).toBeNull();
    expect(text("Código de cliente en el pie. Factura Nº 482913")).toBeNull();
    expect(text("código: ver abajo\nNIF 482913")).toBeNull();
    expect(text("Your code\n\nAccount #: 482 913")).toBeNull();
  });

  it("a number a phrase like \"promo code\" introduces is never the one-time code (Codex review of the plan)", () => {
    expect(text("Promo code: 482913. Your verification code follows. Keep this message for your records.\n654321")).toBe("654321");
    expect(text("Código postal: 110001. Tu código de acceso:\n\n482913")).toBe("482913");
  });

  // plan 394, Codex code review
  it("a label with its number sign counts after \"your\" too; a phrase or label wrapped onto the next line still counts", () => {
    expect(text("Your invoice number: 482913. Your verification code follows.\nPlease keep this message for your records.\n654321.")).toBe("654321");
    expect(text("Ship to Calle 5, postal\ncode: 110001")).toBeNull();
    // (round 2) a number sign alone marks the label too
    expect(text("Your invoice # 482913. Your verification code follows.\nPlease keep this message for your records.\n654321.")).toBe("654321");
  });

  it("keeps a number with its label across a line break", () => {
    expect(text("Your code is ready. Invoice No.:\r\n482913")).toBeNull();
    expect(findCode("Your sign-in code", "Order number:\n777888\nEnter 482913 to continue")).toBe("482913");
    expect(findCode("Tu código de acceso", "Código postal:\n110001\nEscribe 482913 para continuar")).toBe("482913");
  });

  it("history under a header dated Data, Datum, Fecha or Date ends the text too", () => {
    expect(text("OK\nDa: Acme\nData: lunedì\nOggetto: Accesso\nYour code: 111111")).toBeNull();
    expect(text("OK\r\nVan: Acme\r\nDatum: maandag\r\nOnderwerp: Toegang\r\nJe code: 111111")).toBeNull();
    expect(text("OK\nFrom: Acme\nDate: Monday\nSubject: Access\nYour code: 111111")).toBeNull();
    // (round 2) no space after the colon
    expect(text("OK\nFrom:Acme\nDate:Monday\nSubject:Access\nYour code: 111111")).toBeNull();
  });

  it("still finds a real code beside them", () => {
    expect(text("Use promo code SAVE20 later. Your verification code is 482913.")).toBe("482913");
    expect(text("Invoice 777888 is paid. Your sign-in code: 482913")).toBe("482913");
    // a label after "your" introduces the code
    expect(text("Use this code to verify your account: 482913")).toBe("482913");
    expect(text("Usa este código para confirmar tu cuenta:\n\n482913")).toBe("482913");
    // the subject's one-candidate rule no longer counts a labelled number
    expect(findCode("Your sign-in code", "Order 777888 is on its way.\n\nEnter 482913 to continue")).toBe("482913");
  });

  it("names a code only with a word that announces one (plan 243)", () => {
    expect(namesCode("Copy the promo code", "482913")).toBe(false);
    expect(namesCode("Copy the code", "482913")).toBe(true);
  });

  it("has words for every language Terno ships", () => {
    for (const id of LOCALE_IDS) expect(CODE_WORDS[id].length).toBeGreaterThan(0);
    for (const id of LOCALE_IDS) expect(CODE_NOT_WORDS[id].length + CODE_NOT_LABELS[id].length).toBeGreaterThan(0);
  });
});

describe("fresh codes", () => {
  const now = Date.UTC(2026, 9, 29, 12);
  it("are at most two hours old", () => {
    expect(codeFresh(now, now)).toBe(true);
    expect(codeFresh(now - CODE_MAX_AGE, now)).toBe(true);
    expect(codeFresh(now - CODE_MAX_AGE - 1, now)).toBe(false);
  });
  it("allow a few minutes of the sender's clock running ahead, no more", () => {
    expect(codeFresh(now + 60_000, now)).toBe(true);
    expect(codeFresh(now + 3_600_000, now)).toBe(false);
    expect(codeFresh(Number.NaN, now)).toBe(false);
  });
});

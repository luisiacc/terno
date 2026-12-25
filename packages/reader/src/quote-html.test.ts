// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { QUOTE_STYLE, textToHtml } from "@terno/richtext";
import { withoutTrailingQuote } from "./quote-html";

describe("HTML mail's trailing history, the same rule as plain text's", () => {
  it("Gmail's and Apple Mail's quotes fold, the reply stays", () => {
    const gmail = withoutTrailingQuote('<div dir="ltr">Listo.</div><br><div class="gmail_quote"><div class="gmail_attr">El mar, Yuki escribió:<br></div><blockquote class="gmail_quote">Mándame el archivo</blockquote></div>');
    expect(gmail).toContain("Listo.");
    expect(gmail).not.toContain("Mándame");
    const apple = withoutTrailingQuote('<div>Gracias.</div><div>On Oct 20, Yuki wrote:</div><blockquote type="cite">El contrato</blockquote>');
    expect(apple).toContain("Gracias.");
    expect(apple).not.toContain("El contrato");
  });

  it("what Terno itself sends folds too: its quote is a plain blockquote under the attribution", () => {
    const html = `<div>Mi respuesta</div><div><br></div>${textToHtml("On Monday, Ana wrote:\n> la pregunta")}`;
    expect(html).toContain("<blockquote");
    const main = withoutTrailingQuote(html);
    expect(main).toContain("Mi respuesta");
    expect(main).not.toContain("la pregunta");
    expect(main).not.toContain("wrote:");
  });

  it("a quote the sender wrote, with no attribution, is what they said", () => {
    expect(withoutTrailingQuote(`<div>As the poem says:</div><blockquote style="${QUOTE_STYLE}">Caminante, no hay camino</blockquote>`)).toBeNull();
  });

  it("an inline reply, a bare forward and mail with no quote have nothing to fold", () => {
    expect(withoutTrailingQuote('<blockquote type="cite">¿Fecha?</blockquote><div>El 3.</div><blockquote type="cite">Gracias</blockquote>')).toBeNull();
    expect(withoutTrailingQuote('<div class="gmail_quote"><div>---------- Forwarded message ---------</div><div>El contrato</div></div>')).toBeNull();
    expect(withoutTrailingQuote("<p>Hola</p>")).toBeNull();
  });

  // plan 318: shapes from a real mailbox (made-up text), each shown whole before
  it("classic Outlook's history, under its divider and From / Sent / Subject header, folds", () => {
    const divider = (from: string, sent: string, to: string, subject: string) =>
      `<div><div style="border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0cm 0cm 0cm"><p class="MsoNormal"><b><span>${from}</span></b><span> Ana Ruiz &lt;ana@example.com&gt;<br><b>${sent}</b> lunes, 3 de noviembre de 2026 10:02<br><b>${to}</b> Luis<br><b>${subject}</b> Contrato<o:p></o:p></span></p></div></div>`;
    for (const [from, sent, to, subject] of [["From:", "Sent:", "To:", "Subject:"], ["De:", "Enviado el:", "Para:", "Asunto:"]]) {
      const main = withoutTrailingQuote(`<div class="WordSection1"><p class="MsoNormal">Recibido, gracias.<o:p></o:p></p><p class="MsoNormal"><o:p>&nbsp;</o:p></p>${divider(from!, sent!, to!, subject!)}<p class="MsoNormal"><o:p>&nbsp;</o:p></p><p class="MsoNormal">Te mando el contrato.<o:p></o:p></p><blockquote><p class="MsoNormal">On Oct 20, Yuki wrote:</p><p>Lo de antes</p></blockquote></div>`);
      expect(main).toContain("Recibido, gracias.");
      expect(main).not.toContain("Ana Ruiz");
      expect(main).not.toContain("Te mando el contrato.");
      expect(main).not.toContain("Lo de antes");
      expect(main).not.toContain("border-top");
    }
  });

  it("Outlook's Original Message paragraph and a bare header in the reply's own block fold from their line", () => {
    const original = withoutTrailingQuote('<div class="WordSection1"><p class="MsoPlainText">Listo, firmado.</p><p class="MsoPlainText"><span>-----Original Message-----<br>From: Ana Ruiz &lt;ana@example.com&gt;<br>Sent: Monday, November 3, 2026 10:02 AM<br>To: Luis<br>Subject: Contrato</span></p><p class="MsoPlainText">¿Lo firmas hoy?</p></div>');
    expect(original).toContain("Listo, firmado.");
    expect(original).not.toContain("Original Message");
    expect(original).not.toContain("¿Lo firmas hoy?");
    const bare = withoutTrailingQuote("<p>Nos vemos el lunes.</p><p>Ana</p><br><br><strong>From:</strong> Luis<br><strong>Sent:</strong> Friday<br><strong>To:</strong> Ana<br><strong>Subject:</strong> Lunes<br><br><p>¿Nos vemos el lunes?</p>");
    expect(bare).toContain("Nos vemos el lunes.");
    expect(bare).toContain("Ana");
    expect(bare).not.toContain("Friday");
    expect(bare).not.toContain("¿Nos vemos");
    expect(bare).not.toMatch(/<br>$/);
    const shared = withoutTrailingQuote("<div>Nos vemos el lunes.<br><br><b>From:</b> Luis<br><b>Sent:</b> Friday<br><b>Subject:</b> Lunes<br><br>¿Nos vemos el lunes?</div>");
    expect(shared).toContain("Nos vemos el lunes.");
    expect(shared).not.toContain("Friday");
  });

  it("a From: the reply says mid-sentence, or one whose Sent and Subject are a quote's, is the reply talking", () => {
    expect(withoutTrailingQuote("<p>I changed the <b>From:</b> field.<br><b>Sent:</b> stays<br><b>Subject:</b> too</p><p>Thanks</p>")).toBeNull();
    const borrowed = withoutTrailingQuote('<div>Listo.</div><div>From: our records, the balance is zero.</div><div>On Monday, Ana wrote:</div><blockquote type="cite"><div>Sent: Friday</div><div>Subject: Saldo</div></blockquote>');
    expect(borrowed).toContain("From: our records, the balance is zero.");
    expect(borrowed).not.toContain("Saldo");
  });

  it("an Outlook header in a Gmail quote is that quote's history; one with nothing above it is a forward", () => {
    const gmail = withoutTrailingQuote('<div dir="ltr">Perfecto.</div><div class="gmail_quote"><div class="gmail_attr">El lun, Ana escribió:</div><blockquote class="gmail_quote"><p>Va.</p><b>From:</b> Luis<br><b>Sent:</b> Friday<br><b>Subject:</b> Lunes<br><p>¿Lunes?</p></blockquote></div>');
    expect(gmail).toContain("Perfecto.");
    expect(gmail).not.toContain("escribió");
    expect(gmail).not.toContain("Va.");
    expect(withoutTrailingQuote("<div><b>From:</b> Ana<br><b>Sent:</b> Friday<br><b>Subject:</b> Contrato</div><p>El contrato</p>")).toBeNull();
  });

  it("a disclaimer or signature under the quote stays and the quote above it folds; anything else there keeps the mail whole", () => {
    const disclaimer = "Este mensaje es confidencial y para uso exclusivo de su destinatario.";
    const gmailQuote = (body: string) => `<div class="gmail_quote"><div class="gmail_attr">El lun, Ana escribió:</div><blockquote class="gmail_quote">${body}</blockquote></div>`;
    const footer = withoutTrailingQuote(`<div dir="ltr">Recibido.</div>${gmailQuote(`<p>Te mando el contrato.</p><p><span>${disclaimer}</span></p>`)}<br><p dir="ltr"><span>${disclaimer}</span></p>`);
    expect(footer).toContain("Recibido.");
    expect(footer).not.toContain("Te mando el contrato.");
    expect(footer?.split(disclaimer).length).toBe(2);
    const signature = withoutTrailingQuote(`<div dir="ltr">Recibido.</div>${gmailQuote("<p>Te mando el contrato.</p>")}<span class="gmail_signature_prefix">-- </span><br><div dir="ltr" class="gmail_signature"><p>Luis · Despacho</p><img src="https://example.com/logo.png" alt="logo"></div>`);
    expect(signature).toContain("Luis · Despacho");
    expect(signature).not.toContain("Te mando el contrato.");
    expect(withoutTrailingQuote(`<div dir="ltr">Ver abajo.</div>${gmailQuote("<p>¿Fecha?</p>")}<p>El 3, a las diez.</p>`)).toBeNull();
    // a short answer under the question it answers is no footer, though its word is in the question
    expect(withoutTrailingQuote(`<div dir="ltr">Ver abajo.</div>${gmailQuote("<p>Yes or no?</p>")}<p>Yes</p>`)).toBeNull();
  });

  it("Yahoo's quote container folds with the attribution inside it", () => {
    const main = withoutTrailingQuote('<div class="ydp1a2b3c4dyahoo-style-wrap"><div>Hecho.</div></div><div id="ydp9f8e7d6cyahoo_quoted_123" class="ydp9f8e7d6cyahoo_quoted"><div>On Monday, Ana wrote:</div><div><div>¿Lo hiciste?</div></div></div>');
    expect(main).toContain("Hecho.");
    expect(main).not.toContain("wrote:");
    expect(main).not.toContain("¿Lo hiciste?");
    const byId = withoutTrailingQuote('<div>Hecho.</div><div id="ydp9f8e7d6cyahoo_quoted_123"><div>On Monday, Ana wrote:</div><div>¿Lo hiciste?</div></div>');
    expect(byId).toContain("Hecho.");
    expect(byId).not.toContain("¿Lo hiciste?");
  });

  // plan 318, after the Codex code review
  it("the reply's own From line, a rule inside a sentence and a header in a cell beside the reply stay", () => {
    const own = withoutTrailingQuote("<p>Sounds good.</p><p>From: my inbox, this is the one.</p><hr><p>From: Ana<br>Sent: Monday<br>Subject: Loan</p><p>Old mail</p>");
    expect(own).toContain("From: my inbox, this is the one.");
    expect(own).not.toContain("Old mail");
    const rule = withoutTrailingQuote("<div>Use account <b>________</b><br>From: Ana<br>Sent: Monday<br>Subject: Loan<br>Old mail</div>");
    expect(rule).toContain("________");
    expect(rule).not.toContain("Old mail");
    expect(withoutTrailingQuote("<table><tr><td>Thanks.<br>From: Ana<br>Sent: Monday<br>Subject: Loan<br>Old mail</td><td>My new number is 555-0100.</td></tr></table>")).toBeNull();
    expect(withoutTrailingQuote("<p>Thanks.</p><p><b>From&nbsp;:</b> Ana<br><b>Sent:</b> Monday<br><b>Subject:</b> Loan</p><p>Old mail</p>")).not.toContain("Old mail");
  });

  it("an attribution's block keeps a picture, and a line ending in wrote: above a container that has its own is the sender's", () => {
    const picture = withoutTrailingQuote('<p>Here is my screenshot.</p><div><img src="cid:reply"><br>On Monday, Ana wrote:</div><blockquote type="cite">Old request</blockquote>');
    expect(picture).toContain('src="cid:reply"');
    expect(picture).not.toContain("Old request");
    const heading = withoutTrailingQuote('<p>Hi</p><h2>My proposal, as I wrote:</h2><div class="yahoo_quoted"><div>On Monday, Ana wrote:</div><p>Old mail</p></div>');
    expect(heading).toContain("My proposal, as I wrote:");
    expect(heading).not.toContain("Old mail");
  });

  it("a footer is matched as one run, whatever its lines' spacing, and a short answer before it keeps the mail whole", () => {
    const disclaimer = ["This message is confidential.", "Please delete it if received in error."];
    const gmailQuote = (body: string) => `<div class="gmail_quote"><div class="gmail_attr">El lun, Ana escribió:</div><blockquote class="gmail_quote">${body}</blockquote></div>`;
    const split = withoutTrailingQuote(`<div dir="ltr">Recibido.</div>${gmailQuote(`<p>Is it OK?</p><div>${disclaimer[0]}</div><div>${disclaimer[1]}</div>`)}<p>${disclaimer.join(" ")}</p>`);
    expect(split).not.toContain("Is it OK?");
    expect(split).toContain(disclaimer.join(" "));
    expect(withoutTrailingQuote(`<div dir="ltr">Ver abajo.</div>${gmailQuote(`<p>Is it OK?</p><p>${disclaimer.join(" ")}</p>`)}<p>OK</p><p>${disclaimer.join(" ")}</p>`)).toBeNull();
  });

  it("plan 360: handles deeply nested quotes and blocks with many <br> elements accurately", () => {
    let nested = "<p>Original seed message</p>";
    for (let i = 0; i < 60; i++) nested = `<div class="gmail_quote"><div class="gmail_attr">On day ${i}, Ana wrote:</div><blockquote class="gmail_quote">Reply ${i}${nested}</blockquote></div>`;
    const brs = "<br>".repeat(400);
    const html = `<div>Latest answer.${brs}On Monday, <a href="mailto:ana@x">Ana</a> wrote:</div><blockquote type="cite">Quoted</blockquote>${nested}`;
    const main = withoutTrailingQuote(html);
    expect(main).not.toBeNull();
    expect(main).toContain("Latest answer.");
    expect(main).not.toContain("Original seed message");
    expect(main).not.toContain("On Monday,");
  });

  // plan 394: more languages, and the dashed attribution
  it("a plain blockquote under an Italian, Portuguese, Dutch or dashed attribution folds", () => {
    for (const line of ["Il giorno lun 3 nov 2026 Ana ha scritto:", "Em seg., 3 de nov. de 2026, Ana escreveu:", "---- On Mon, 03 Nov 2026 Ana wrote ----"]) {
      const main = withoutTrailingQuote(`<div>Va bene.</div><div>${line}</div><blockquote>la domanda</blockquote>`);
      expect(main, line).toContain("Va bene.");
      expect(main, line).not.toContain("la domanda");
      expect(main, line).not.toContain(line.slice(0, 12));
    }
  });

  it("a Dutch attribution whose address is a link (the verb before the name) folds with its whole line", () => {
    const main = withoutTrailingQuote('<div>Prima.</div><div>Op ma 3 nov 2026 om 10:02 schreef Ana &lt;<a href="mailto:ana@x.nl">ana@x.nl</a>&gt;:</div><blockquote>de vraag</blockquote>');
    expect(main).toContain("Prima.");
    expect(main).not.toContain("de vraag");
    expect(main).not.toContain("schreef");
  });

  it("the From / Sent / Subject header folds in Italian, Portuguese and Dutch", () => {
    for (const [from, sent, subject] of [["Da:", "Inviato:", "Oggetto:"], ["De:", "Enviada:", "Assunto:"], ["Van:", "Verzonden:", "Onderwerp:"]]) {
      const main = withoutTrailingQuote(`<p>Ricevuto.</p><div style="border-top:solid #E1E1E1 1.0pt"><p><b>${from}</b> Ana &lt;ana@example.com&gt;<br><b>${sent}</b> lunedì 3 novembre 2026<br><b>${subject}</b> Contratto</p></div><p>Ti mando il contratto.</p>`);
      expect(main, from).toContain("Ricevuto.");
      expect(main, from).not.toContain("Ti mando");
    }
  });

  it("ignores Outlook markers inside a quoted block so inline replies after them stay intact", () => {
    const inline = withoutTrailingQuote('<blockquote type="cite"><div>Question</div><div id="divRplyFwdMsg">From: Alice</div></blockquote><div>My answer!</div>');
    expect(inline).toBeNull();
    const gmailWrappingOutlook = withoutTrailingQuote('<div>Sounds good.</div><div class="gmail_quote"><div class="gmail_attr">On Mon, Ana wrote:</div><blockquote class="gmail_quote"><div>Earlier</div><div id="appendonsend"></div><div id="divRplyFwdMsg">From: Bob</div></blockquote></div>');
    expect(gmailWrappingOutlook).toContain("Sounds good.");
    expect(gmailWrappingOutlook).not.toContain("Earlier");
    expect(gmailWrappingOutlook).not.toContain("gmail_quote");
  });

  it("consults keep() before stripping a trailing quote that wraps an Outlook marker", () => {
    const html = '<p>Done.</p><blockquote type="cite"><div id="divRplyFwdMsg">From: Ana</div>Can you deploy?<div>Yes.</div><p>Can you test?</p></blockquote>';
    expect(withoutTrailingQuote(html, (lines) => lines.some((l) => l.trim() === "Yes."))).toBeNull();
  });
});

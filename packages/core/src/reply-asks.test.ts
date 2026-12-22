/** Plan 537: a request that only asks the reader to write back, and to whom. */
import { expect, it } from "vitest";
import { repliesTo, sameWhom } from "./reply-asks";

it("whom a request says to write to, before what it's about (en, es)", () => {
  expect(repliesTo("Answer Bruno about which number to call")).toBe("bruno");
  expect(repliesTo("Answer Bruno Prado about meeting today at 5:00 PM")).toBe("bruno prado");
  expect(repliesTo("Reply to Karl Brandt")).toBe("karl brandt");
  expect(repliesTo("Reply to Karin with the ETA, cause and credits")).toBe("karin");
  expect(repliesTo("Tell Mom which room you want")).toBe("mom");
  expect(repliesTo("Let Ana know whether you can host")).toBe("ana");
  expect(repliesTo("Responder a mamá qué cuarto quieres")).toBe("mama");
  expect(repliesTo("Decirle a mamá si vas en Navidad")).toBe("mama");
  expect(repliesTo("Contestarle a Íñigo sobre la reunión")).toBe("inigo");
  expect(repliesTo("Avisar al señor Ruiz antes del lunes")).toBe("senor ruiz");
});

it("never a thing to do, a thing to answer, or nobody named", () => {
  for (const text of ["Get approval from Nina", "Send Jess your draft", "Call Bruno at 5:00 PM", "Sign the vendor contract", "Pay $12 for the bus", "Bring the tamales", "Answer the survey", "Responder el cuestionario", "Reply with your size", "Decirle si vienes", "Reply C to confirm Sofia's cleaning", "Tellurium order for Ana", "Enviar a Ana el contrato"]) expect(repliesTo(text), text).toBeNull();
});

it("one person, whole or by the first name", () => {
  expect(sameWhom("bruno", "bruno prado")).toBe(true);
  // a title ends no name
  expect([repliesTo("Answer Ms. Greer about the bus"), repliesTo("Decirle a la Sra. Ruiz si vienes"), repliesTo("Let Dr. Vega know if 5 works")]).toEqual(["ms greer", null, "dr vega"]);
  expect(sameWhom("ms greer", "ms smith")).toBe(false);
  expect(sameWhom("ana", "anabel")).toBe(false);
  expect(sameWhom("mom", "dad")).toBe(false);
});

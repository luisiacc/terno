import { describe, expect, it } from "vitest";
import { isInstruction } from "./imperative";

describe("an instruction typed in ⌘K (plan 161, pass 3)", () => {
  it("a sentence that starts with a mail action is one, in English and Spanish", () => {
    for (const s of [
      "Archive shipping notices older than a month",
      "delete all newsletters from Netflix",
      "Move receipts from Uber to Travel",
      "mark everything from GitHub as read",
      "Archiva los envíos de más de un mes",
      "Mueve los recibos de Uber a Viajes",
      "marca todo lo de GitHub como leído",
      // an apostrophe in a word is no quote
      "archive everything from O'Brien's team older than a week",
    ])
      expect(isInstruction(s), s).toBe(true);
  });

  it("a task is one too (plan 446): what Ask will write, reply, forward or remind about leads", () => {
    for (const s of ["write a draft for an email for sam estrein saying we will give him an update this week", "reply to Ana: Monday works", "forward the contract to Jo", "remind me Friday about the lease", "escríbele a Marta que llego tarde", "recuérdame el viernes lo del contrato"]) expect(isInstruction(s), s).toBe(true);
    for (const s of ["remind me what Ana said", "recuérdame qué dijo Ana", "write", "reply from:ana"]) expect(isInstruction(s), s).toBe(false);
  });

  it("a search keeps the search first: one verb, a short phrase, an operator, quotes, a name", () => {
    for (const s of ["archive", "delete account", "archive old mail", "Mark Twain letters to Olivia", "from:ana archive old mail", "archive \"weekly report\" from bob", "archive 'weekly report' from bob", "archive ‘weekly report’ from bob", "archive 'weekly report', from bob", "archive 'Bob’s report' from May", "invoice March from Uber", "what did Isabella say about the payment?", "move to Berlin"])
      expect(isInstruction(s), s).toBe(false);
  });
});

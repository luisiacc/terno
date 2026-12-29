import { describe, expect, it } from "vitest";
import { saysQuote, toldApart } from "./same-words";

describe("plan 583: two readings of one thing, by what their emails say", () => {
  it("a quote counts only word for word, and long enough to be about something", () => {
    expect(saysQuote("Hi Ana,\nYour app's access ends on December 31.", "your app's access ends on December 31")).toBe(true);
    expect(saysQuote("Your app's access ends on December 30.", "your app's access ends on December 31")).toBe(false);
    // never part of a word or a number
    expect(saysQuote("Pay invoice 1001 by Friday the 11th", "pay invoice 1001 by Friday the 1")).toBe(false);
    expect(saysQuote("It's due Friday", "due Friday")).toBe(false);
    expect(saysQuote("anything", "")).toBe(false);
  });

  it("a word one email says and the other doesn't tells them apart; a reader's own wording doesn't", () => {
    const water = { words: "Pay the water bill", mail: "Water: your bill is due on December 15" };
    const power = { words: "Pay the electricity bill", mail: "Electricity: your bill is due on December 15" };
    const bill = "your bill is due on December 15";
    expect(toldApart(water, power, bill)).toBe(true);
    expect(toldApart(power, water, bill)).toBe(true);
    // one side alone names it
    expect(toldApart({ ...water, words: "Pay the bill" }, power, bill)).toBe(true);
    // both emails list both, and each device read one
    const mail = "Your water bill is due on December 15. Your electricity bill is due on December 15.";
    expect(toldApart({ words: water.words, mail }, { words: power.words, mail }, "Your electricity bill is due on December 15")).toBe(true);
    // invoices told apart by number alone, however short
    expect(toldApart({ words: "Pay invoice 7", mail: "Invoice 7 is due" }, { words: "Pay invoice 8", mail: "Invoice 8 is due" }, "is due")).toBe(true);
    // the same alert, worded otherwise from the one sentence
    const alert = "Your app's access ends on December 31";
    expect(toldApart({ words: "App access ends soon", mail: alert }, { words: "Losing app access December 31", mail: alert }, alert)).toBe(false);
  });

  it("reference numbers and short codes tell two emails apart, though neither item says them; a running balance doesn't (Codex's review, 2)", () => {
    const quote = "Your payment of $50 is due on December 12";
    const about = (head: string, words = "Pay $50 to Acme") => ({ words, mail: `${head}\n${quote}.` });
    expect(toldApart(about("Invoice 1001"), about("Invoice 1002"), quote)).toBe(true);
    expect(toldApart(about("Invoice INV-2207A"), about("Invoice INV-2208A"), quote)).toBe(true);
    expect(toldApart(about("Invoice INV-2026-01"), about("Invoice INV-2026-02"), quote)).toBe(true);
    expect(toldApart(about("Available balance: USD 1250.50"), about("Available balance: USD 1234.10"), quote)).toBe(false);
    expect(toldApart(about("Sent 2026-12-28"), about("Sent 2026-12-29"), quote)).toBe(false);
    expect(toldApart(about("For the UK office", "Pay the UK office"), about("For the US office", "Pay the US office"), quote)).toBe(true);
    expect(toldApart(about("Balance: $112.40 of $1,500.00, 12.5% used"), about("Balance: $98.10 of $1,200.00, 71.25% used"), quote)).toBe(false);
    expect(toldApart(about("See https://acme.test/n/82731"), about("See https://acme.test/n/99120"), quote)).toBe(false);
  });
});

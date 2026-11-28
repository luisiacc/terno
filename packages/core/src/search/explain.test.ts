import { describe, expect, it } from "vitest";
import { explainSearch } from "./explain";

const lookup = {
  accounts: [{ id: 1, email: "luis@acme.example", display_name: "Acme Studio" }, { id: 2, email: "luis.cordero@gmail.com", display_name: "Personal" }],
  categories: [{ id: 1, name: "Receipts" }, { id: 2, name: "Reading" }],
};
const NOW = Date.UTC(2026, 9, 22, 16);

describe("plan 299: how a search read what an agent wrote", () => {
  it("says nothing about a query it read as written", () => {
    expect(explainSearch("from:ana subject:\"due friday\" is:unread in:inbox account:acme category:receipts after:30d -newsletter is:bulk", lookup, NOW)).toEqual([]);
    // a prefix of a category's name names it, as the resolver reads it
    expect(explainSearch("category:rece", lookup, NOW)).toEqual([]);
  });

  it("names the categories and accounts there are when one named matches none", () => {
    const [category] = explainSearch("category:newsletters", lookup, NOW);
    expect(category).toContain("No category matches 'newsletters', so nothing can match");
    expect(category).toContain("Receipts, Reading");
    expect(explainSearch("-category:junk", lookup, NOW)[0]).toContain("it excluded nothing");
    const [account] = explainSearch("account:work", lookup, NOW);
    expect(account).toContain("luis@acme.example (Acme Studio)");
  });

  it("says OR, braces, unknown operators and bad dates were searched as words, and what to write instead", () => {
    const notes = explainSearch("Mexico OR Monterrey {invoice factura} is:newsletter after:lastweek", lookup, NOW);
    expect(notes).toHaveLength(4);
    expect(notes[0]).toMatch(/^OR isn't an operator.*comma/);
    expect(notes.find((n) => n.startsWith("Braces"))).toContain("use a comma");
    expect(notes.find((n) => n.startsWith("'is:newsletter'"))).toContain("is:unread|read|starred|bulk");
    expect(notes.find((n) => n.startsWith("'after:lastweek'"))).toContain("YYYY-MM-DD");
  });

  it("leaves quoted text alone: it asked for those words", () => {
    expect(explainSearch('"is:foo" "this OR that"', lookup, NOW)).toEqual([]);
  });
});

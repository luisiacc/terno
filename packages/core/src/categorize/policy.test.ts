import { describe, expect, it } from "vitest";
import type { CategoryScore } from "./model";
import { betaCdf, betaQuantile, candidateCategories, decide, POLICY, senderVetoed, valvePaused, type CategoryPolicy, type PolicyInput, type Vetoes } from "./policy";

const score = (over: Partial<CategoryScore> = {}): CategoryScore => ({
  categoryId: 1,
  p: 0.99,
  prior: 0,
  I: 4,
  identityShare: 1,
  identityFit: 1,
  C: 1,
  Nint: 1,
  identity: "sender",
  identitySupport: 12,
  domainSenders: 1,
  positives: 40,
  positiveSenders: 6,
  words: 5,
  coverage: 0.5,
  consumer: false,
  ...over,
});
const cats = (over: Partial<CategoryPolicy> = {}) => new Map([[1, { autoApply: true, kept: 0, reverted: 0, ...over }], [2, { autoApply: true, kept: 0, reverted: 0 }], [3, { autoApply: true, kept: 0, reverted: 0 }]]);
const input = (over: Partial<PolicyInput> = {}): PolicyInput => ({
  mode: "auto",
  autoEligible: true,
  scores: [score()],
  categories: cats(),
  vetoes: new Map(),
  lookAlike: false,
  senderSupport: 12,
  automatedSender: false,
  ...over,
});
const one = (over: Partial<PolicyInput> = {}) => decide(input(over))[0]!;
const veto = (v: Partial<Vetoes>) => new Map([[1, { hard: false, senderRemovals: 0, senderPositives: 0, ...v }]]);

describe("categorization policy", () => {
  it("auto-applies on strong identity evidence", () => {
    expect(one()).toMatchObject({ decision: "auto", gate: "auto:identity" });
  });

  it("needs p ≥ 0.97 to auto-apply, p ≥ 0.80 to suggest", () => {
    expect(one({ scores: [score({ p: 0.969 })] })).toMatchObject({ decision: "suggest" });
    expect(one({ scores: [score({ p: POLICY.suggestP })] })).toMatchObject({ decision: "suggest" });
    expect(one({ scores: [score({ p: 0.79 })] })).toMatchObject({ decision: "none", gate: "low" });
  });

  it("needs 5 examples to auto-apply and 3 to suggest", () => {
    expect(one({ scores: [score({ positives: 4 })] })).toMatchObject({ decision: "suggest", gate: "suggest" });
    expect(one({ scores: [score({ positives: 2 })] })).toMatchObject({ decision: "none", gate: "few-examples" });
  });

  it("identity path: calibrated identity ≥ 0.9 with support ≥ 3; a domain only once several of its senders are in the category", () => {
    expect(one({ scores: [score({ identityFit: 0.89 })] })).toMatchObject({ decision: "suggest" });
    // a big category's llr is smaller than a small one's for the same filing rate: the gate doesn't care
    expect(one({ scores: [score({ I: 1.5, identityFit: 0.95 })] })).toMatchObject({ decision: "auto" });
    expect(one({ scores: [score({ identitySupport: 2 })] })).toMatchObject({ decision: "suggest" });
    expect(one({ scores: [score({ identity: "domain", domainSenders: 2 })] })).toMatchObject({ decision: "suggest" });
    expect(one({ scores: [score({ identity: "domain", domainSenders: 3 })] })).toMatchObject({ decision: "auto" });
    expect(one({ scores: [score({ identity: "list" })] })).toMatchObject({ decision: "auto" });
  });

  it("content path: only for unknown senders, with strong content and a broad category", () => {
    const content = score({ I: 0, identityShare: 0, identityFit: 0, identity: null, identitySupport: 0, C: 3, Nint: 1.5 });
    expect(one({ scores: [content], senderSupport: 0 })).toMatchObject({ decision: "auto", gate: "auto:content" });
    expect(one({ scores: [content], senderSupport: 3 })).toMatchObject({ decision: "suggest" });
    expect(one({ scores: [{ ...content, C: 2 }], senderSupport: 0 })).toMatchObject({ decision: "suggest" });
    expect(one({ scores: [{ ...content, positives: 29 }], senderSupport: 0 })).toMatchObject({ decision: "suggest" });
    expect(one({ scores: [{ ...content, positiveSenders: 4 }], senderSupport: 0 })).toMatchObject({ decision: "suggest" });
  });

  it("never auto-applies against the sender (calibrated identity ≤ 0.3)", () => {
    expect(one({ scores: [score({ I: -1, identityShare: 0.3, identityFit: 0.6, C: 4, Nint: 3, identity: "sender" })], senderSupport: 0 })).toMatchObject({ decision: "suggest", gate: "suggest" });
    expect(decide(input({ scores: [score({ identityShare: 0.1, identityFit: 0.95 })] }))[0]!.decision).toBe("none");
  });

  it("suggests against the sender's history only on strong content", () => {
    expect(one({ scores: [score({ identityShare: 0.1, C: 2, Nint: 1 })] })).toMatchObject({ decision: "none", gate: "counter-identity" });
    expect(one({ scores: [score({ identityShare: 0.1, C: 4, Nint: 0.9 })] })).toMatchObject({ decision: "none" });
    expect(one({ scores: [score({ identityShare: 0.1, C: 4, Nint: 2 })] })).toMatchObject({ decision: "suggest" });
    // no identity at all is not counter-evidence
    expect(one({ scores: [score({ identity: null, identitySupport: 0, identityShare: 0, identityFit: 0, I: 0, C: 1, Nint: 0 })], senderSupport: 0 })).toMatchObject({ decision: "suggest" });
  });

  it("no suggestion or filing without the sender or the category's own words: the prior, intents and number shapes aren't (plan 323)", () => {
    expect(one({ scores: [score({ p: 0.9, I: 0, C: 0, Nint: 0, words: 0 })] })).toMatchObject({ decision: "none", gate: "no-evidence" });
    // an amount and a PDF (intents), a year (a number's shape in C): every kind of mail has them
    expect(one({ scores: [score({ p: 0.94, I: 0, C: 1.7, Nint: 3, words: 0 })] })).toMatchObject({ decision: "none", gate: "no-evidence" });
    expect(one({ mode: "suggest", scores: [score({ p: 0.9, I: 0, C: 1, Nint: 0, words: 1 })] })).toMatchObject({ decision: "suggest" });
    // the sender silent, the words must carry it: an intent repeats a word ("receipt") and can't make up for weak content
    expect(one({ mode: "suggest", scores: [score({ p: 0.97, I: 0, C: 0.9, Nint: 3, words: 3 })] })).toMatchObject({ decision: "none", gate: "weak-content" });
    expect(one({ mode: "suggest", scores: [score({ p: 0.9, I: 2, C: -1, Nint: 0, words: 0 })] })).toMatchObject({ decision: "suggest" });
  });

  it("files on content or a domain only with the category's own words (plan 323)", () => {
    const content = { I: 0, identity: null, identityFit: 0, identitySupport: 0, C: 4, Nint: 3 } as const;
    expect(one({ senderSupport: 0, scores: [score({ ...content, words: 3 })] })).toMatchObject({ decision: "auto", gate: "auto:content" });
    expect(one({ senderSupport: 0, scores: [score({ ...content, words: 2 })] })).toMatchObject({ decision: "suggest" });
    // stripe.com's receipts make it a strong domain: its terms update shares no word with them, a new person at a client
    // company files, the platform's own machine mail (receipts+acct_…@) only asks
    const domain = { identity: "domain", domainSenders: 3 } as const;
    expect(one({ scores: [score({ ...domain, words: 0, C: -3 })] })).toMatchObject({ decision: "none", gate: "no-evidence" });
    expect(one({ scores: [score({ ...domain, words: 1, C: -1 })] })).toMatchObject({ decision: "suggest", gate: "suggest" });
    expect(one({ scores: [score({ ...domain, words: 3 })] })).toMatchObject({ decision: "auto", gate: "auto:identity" });
    expect(one({ automatedSender: true, scores: [score({ ...domain, words: 3 })] })).toMatchObject({ decision: "suggest" });
  });

  it("filing on content needs two kinds of evidence, a good share of the mail, and no person at a consumer address (plan 323)", () => {
    const content = { I: 0, identity: null, identityFit: 0, identitySupport: 0, C: 4, Nint: 3, words: 4, coverage: 0.5 } as const;
    const decision = (over: Partial<CategoryScore>) => one({ senderSupport: 0, scores: [score({ ...content, ...over })] }).decision;
    expect(decision({})).toBe("auto");
    // a SaaS "trial ends" mail: the receipts' words, none of their intents
    expect(decision({ Nint: 0 })).toBe("suggest");
    // intents carry it, the words barely
    expect(decision({ C: 1.5, Nint: 3 })).toBe("suggest");
    // a promo whose footer ("questions? contact support") is all it shares: a small part of the mail
    expect(decision({ coverage: 0.2 })).toBe("suggest");
    // a stranger at gmail.com writing like the family
    expect(decision({ consumer: true })).toBe("suggest");
  });

  it("a category kept to its senders asks only about senders, lists and companies already filed there (plan 323)", () => {
    const bound = new Map([[1, { autoApply: true, kept: 0, reverted: 0, bySender: true }]]);
    const content = { I: 0, identity: null, identityFit: 0, identitySupport: 0, C: 4, Nint: 3, words: 4 } as const;
    expect(one({ categories: bound, senderSupport: 0, scores: [score(content)] })).toMatchObject({ decision: "none", gate: "by-sender" });
    expect(one({ categories: bound, scores: [score()] })).toMatchObject({ decision: "auto", gate: "auto:identity" });
    const domain = { identity: "domain", domainSenders: 3, I: 3 } as const;
    expect(one({ mode: "suggest", categories: bound, scores: [score(domain)] })).toMatchObject({ decision: "suggest" });
    // a platform's domain isn't a company already filed: stripe.com's other merchants are newcomers
    expect(one({ mode: "suggest", categories: bound, automatedSender: true, scores: [score(domain)] })).toMatchObject({ decision: "none", gate: "by-sender" });
  });

  it("a veto weighs the user's no's as the model does: two rejections don't outweigh three filings, two removals do (plan 323)", () => {
    expect(senderVetoed({ hard: false, senderRemovals: 2, senderNegativeWeight: 2, senderPositives: 3 })).toBe(false);
    expect(senderVetoed({ hard: false, senderRemovals: 2, senderNegativeWeight: 6, senderPositives: 6 })).toBe(true);
    expect(senderVetoed({ hard: false, senderRemovals: 1, senderNegativeWeight: 3, senderPositives: 0 })).toBe(false);
  });

  it("two categories filing the same mail on content alone ask instead; identity still files (plan 323)", () => {
    const content = { I: 0, identity: null, identityFit: 0, identitySupport: 0, C: 4, Nint: 3, words: 4 } as const;
    const twice = decide(input({ senderSupport: 0, scores: [score({ ...content, categoryId: 1 }), score({ ...content, categoryId: 2 })] }));
    expect(twice.map((x) => [x.decision, x.gate])).toEqual([["suggest", "content-shared"], ["suggest", "content-shared"]]);
    // a client's invoice: the client by sender, Facturas by content
    const mixed = decide(input({ senderSupport: 0, scores: [score({ categoryId: 1 }), score({ ...content, categoryId: 2 })] }));
    expect(mixed.map((x) => x.gate)).toEqual(["auto:identity", "auto:content"]);
  });

  it("vetoes block suggestions too: hard, sender back-off, look-alike", () => {
    expect(one({ vetoes: veto({ hard: true }) })).toMatchObject({ decision: "none", gate: "veto:hard" });
    expect(one({ vetoes: veto({ senderRemovals: 2, senderPositives: 2 }) })).toMatchObject({ decision: "none", gate: "veto:sender" });
    expect(one({ vetoes: veto({ senderRemovals: 2, senderPositives: 3 }) })).toMatchObject({ decision: "auto" });
    expect(one({ vetoes: veto({ senderRemovals: 1, senderPositives: 0 }) })).toMatchObject({ decision: "auto" });
    expect(one({ lookAlike: true })).toMatchObject({ decision: "none", gate: "veto:look-alike" });
  });

  it("a sender kept out of the category's automatic filing is suggested, never filed (plan 282)", () => {
    expect(one({ vetoes: veto({ kept: true }) })).toMatchObject({ decision: "suggest", gate: "veto:kept" });
    // a suggestion stays what it was, and a hard veto still wins
    expect(one({ vetoes: veto({ kept: true }), mode: "suggest" })).toMatchObject({ decision: "suggest", gate: "suggest" });
    expect(one({ vetoes: veto({ kept: true, hard: true }) })).toMatchObject({ decision: "none", gate: "veto:hard" });
  });

  it("respects the global mode, the per-category switch and the auto window", () => {
    expect(one({ mode: "off" })).toMatchObject({ decision: "none" });
    expect(one({ mode: "suggest" })).toMatchObject({ decision: "suggest" });
    expect(one({ autoEligible: false })).toMatchObject({ decision: "suggest" });
    expect(one({ categories: cats({ autoApply: false }) })).toMatchObject({ decision: "suggest" });
    expect(one({ categories: new Map() })).toMatchObject({ decision: "none" });
  });

  it("is multi-label for auto, at most two suggestions per thread", () => {
    const ds = decide(input({ scores: [score({ categoryId: 1 }), score({ categoryId: 2 }), score({ categoryId: 3 })] }));
    expect(ds.map((d) => d.decision)).toEqual(["auto", "auto", "auto"]);
    const ss = decide(input({ mode: "suggest", scores: [score({ categoryId: 1, p: 0.85 }), score({ categoryId: 2, p: 0.95 }), score({ categoryId: 3, p: 0.9 })] }));
    expect(ss.map((d) => d.decision)).toEqual(["none", "suggest", "suggest"]);
    expect(ss[0]!.gate).toBe("suggestion-limit");
  });

  it("candidates are what vetoes need to be looked up for", () => {
    expect(candidateCategories([score({ categoryId: 1 }), score({ categoryId: 2, p: 0.5 }), score({ categoryId: 3, positives: 1 })])).toEqual([1]);
  });

  describe("safety valve", () => {
    it("waits for a minimum of matured outcomes", () => {
      expect(valvePaused(0, 1)).toBe(false);
      expect(valvePaused(3, 3)).toBe(false);
      expect(valvePaused(4, 6)).toBe(true);
    });

    it("can't be tripped by a clean record, however short", () => {
      for (const kept of [0, 10, 27, 28, 500]) expect(valvePaused(kept, 0)).toBe(false);
    });

    it("pauses when the 5th percentile of Beta(1+kept, 1+reverted) is below 0.90", () => {
      expect(valvePaused(30, 3)).toBe(true);
      expect(valvePaused(200, 3)).toBe(false);
      expect(one({ categories: cats({ kept: 30, reverted: 3 }) })).toMatchObject({ decision: "suggest" });
      expect(decide(input({ categories: cats({ kept: 30, reverted: 3 }) }))[0]!.gate).toBe("suggest");
      expect(one({ categories: cats({ kept: 200, reverted: 3 }) })).toMatchObject({ decision: "auto" });
    });

    it("computes Beta quantiles correctly", () => {
      expect(betaQuantile(1, 1, 0.5)).toBeCloseTo(0.5, 8);
      // Beta(a, 1) has CDF x^a
      expect(betaQuantile(21, 1, 0.05)).toBeCloseTo(0.05 ** (1 / 21), 8);
      expect(betaCdf(0.3, 2, 5)).toBeCloseTo(0.579825, 5);
      expect(betaQuantile(31, 4, 0.05)).toBeGreaterThan(0.75);
    });
  });
});

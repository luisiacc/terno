import { describe, expect, it } from "vitest";
import { answerSentences, answerWithoutCitations, askOperandsMissing, askReachOf, askStreamText, cleanAnswer, askSpecifics, buildAskSearch, hasUnlinkedSentence, resolveCitations, sameNamePeople, validAskQueries, withoutStrayCitations, withoutWorking } from "./ask";

const NOW = new Date(2026, 10, 5, 12).getTime();

describe("a planned query becomes a structured search (plan 141 revision 4)", () => {
  it("every query looks in all mail, never Spam or Trash, whatever a value says", () => {
    const search = buildAskSearch({ terms: ['in:spam', 'lease" in:trash "x'] }, NOW)!;
    expect(search.view).toBe("all");
    expect(search.query.view).toBe("all");
    expect(search.query.terms.map((t) => [t.field, t.value])).toEqual([["text", "in:spam"], ["text", 'lease" in:trash "x']]);
    expect(search.accountIds).toBeNull();
  });

  it("a value with no words goes; a query with nothing left is dropped; the rest stay", () => {
    expect(buildAskSearch({ terms: ["  ", "!!"] }, NOW)).toBeNull();
    expect(validAskQueries([{ terms: ["!!"] }, { terms: ["lease"] }], NOW).map((v) => v.plan.terms)).toEqual([["lease"]]);
    const q = buildAskSearch({ terms: ["lease"], anyOf: [["only one"], ["a", "b"], ["!!"]] }, NOW)!;
    expect(q.query.terms.map((t) => t.value)).toEqual(["lease", "only one"]);
    expect(q.query.anyOf.map((g) => g.map((t) => t.value))).toEqual([["a", "b"]]);
  });

  it("dates must parse, and after can't be later than today; a bad one goes without losing the query", () => {
    const bad = buildAskSearch({ terms: ["lease"], after: "next tuesday", before: "2026-13-40" }, NOW)!;
    expect(bad.query.after).toBeUndefined();
    expect(bad.query.before).toBeUndefined();
    expect(buildAskSearch({ terms: ["lease"], after: "2099-01-01" }, NOW)!.query.after).toBeUndefined();
    expect(buildAskSearch({ terms: ["lease"], after: "2026-01-01", before: "2026-06-01" }, NOW)!.query).toMatchObject({ after: new Date(2026, 0, 1).getTime(), before: new Date(2026, 5, 1).getTime() });
  });

  it("an address is that address; a name is a word of the header; lengths and counts are bounded", () => {
    expect(buildAskSearch({ terms: [], from: "Ana@X.test" }, NOW)!.query.terms[0]).toMatchObject({ field: "from", value: "ana@x.test" });
    expect(buildAskSearch({ terms: [], from: "Ana Ruiz" }, NOW)!.query.terms[0]).toMatchObject({ field: "from", value: "Ana Ruiz", phrase: true });
    expect(buildAskSearch({ terms: [], to: "bo@x.test" }, NOW)!.query.terms[0]).toMatchObject({ field: "address", value: "bo@x.test" });
    const many = buildAskSearch({ terms: Array.from({ length: 20 }, (_, i) => `w${i}`) }, NOW)!;
    expect(many.query.terms).toHaveLength(6);
    expect(buildAskSearch({ terms: ["x".repeat(500)] }, NOW)!.query.terms[0]!.value).toHaveLength(100);
    expect(validAskQueries(Array.from({ length: 9 }, () => ({ terms: ["a"] })), NOW)).toHaveLength(3);
  });
});

describe("the answer's checks (plan 141 revision 6)", () => {
  it("catches a wrong year, where a draft's check compares month and day", () => {
    expect(askSpecifics("It renews on 1 March 2027.", ["Your lease renews on 1 March 2026."])).toEqual(["2027-3-1"]);
    expect(askSpecifics("It renews on 1 March 2026.", ["Your lease renews on 1 March 2026."])).toEqual([]);
    expect(askSpecifics("It renews on 1 de marzo de 2026.", ["2026-03-01"])).toEqual([]);
    // a date with no year stands for any year's: "as of 3 March"
    expect(askSpecifics("As of 3 March it's fine.", ["2026-03-03"])).toEqual([]);
  });

  it("a code is exact: a leading zero and a digit off are different codes", () => {
    expect(askSpecifics("The code is 0421.", ["The code is 421."])).toEqual(["0421"]);
    expect(askSpecifics("The code is 4921.", ["The code is 4922."])).toEqual(["4921"]);
    expect(askSpecifics("The code is 4921.", ["Door: 4921"])).toEqual([]);
    expect(askSpecifics("It costs 1,200.", ["It costs 1200 a month."])).toEqual([]);
  });

  it("brackets are looked in, citations aren't numbers; an invented link or address is named", () => {
    expect(askSpecifics("Code [4921]. [m1] [2]", ["nothing"])).toEqual(["4921"]);
    expect(askSpecifics("Go to https://evil.test/a and write to a@evil.test.", ["https://good.test b@good.test"])).toEqual(["https://evil.test/a", "a@evil.test"]);
    // bold around it isn't part of it (Codex review of plan 499)
    expect(askSpecifics("Go to **https://good.test/a**.", ["https://good.test/a"])).toEqual([]);
  });
});

describe("citations (plan 141)", () => {
  const labels = new Map([["m1", 0], ["m2", 1], ["m3", 2]]);

  it("numbers what's cited in order of appearance; a label that isn't there is dropped and counted", () => {
    const r = resolveCitations("It renews in March [m3]. Notice is 60 days [m1]. Also [m3] and [m99].", labels);
    expect(r.text).toBe("It renews in March [1]. Notice is 60 days [2]. Also [1] and.");
    expect(r.cited).toEqual([2, 0]);
    expect(r.dropped).toBe(1);
  });

  it("a claim with no citation is what 'not linked' means; copying takes them out", () => {
    expect(hasUnlinkedSentence("It renews in March. [1]")).toBe(false);
    expect(hasUnlinkedSentence("It renews in March [1]. Notice runs for sixty days.")).toBe(true);
    expect(answerWithoutCitations("It renews in March [1]. Notice [2]")).toBe("It renews in March. Notice");
  });
});

describe("unlinked claims and one name for several people (plan 162, after ai162-r03)", () => {
  it("a lead-in ending in ':' isn't a claim, so a fully cited list says nothing", () => {
    // real models open lists this way: the note showed under answers whose every claim was cited
    expect(hasUnlinkedSentence("Here is what Isabella sent you:\n- The invoice is due Friday [1]\n- The venue moved to Calle 5 [2]")).toBe(false);
    expect(hasUnlinkedSentence("Here is what Isabella sent:\n- The invoice is due Friday [1]\n- The venue moved to Calle 5")).toBe(true);
    // what the answer says of itself isn't a claim about the mail (a real model's closing lines)
    expect(hasUnlinkedSentence("Isabella flagged the payment [1]. None of these says what the problem was. I only looked at part of your mail, so there may be more.")).toBe(false);
    expect(hasUnlinkedSentence("Isabella marcó el pago [1]. Solo revisé parte de tu correo.")).toBe(false);
    // Codex review: only what it says about its own search; a claim that starts with "I" or says "may be more" is still one
    expect(hasUnlinkedSentence("Isabella flagged it [1]. I found that the contract renews on Friday.")).toBe(true);
    expect(hasUnlinkedSentence("Isabella flagged it [1]. The renewal fee may be more than $500.")).toBe(true);
    // plan 162 (after ai162-r05, real models): the answer on its own search's reach, in other words
    expect(hasUnlinkedSentence("Isabella flagged it [1]. This covers only what I searched, and more may match.")).toBe(false);
    expect(hasUnlinkedSentence("Isabella lo mencionó [1]. Esto es solo lo que busqué, y puede que haya más.")).toBe(false);
    expect(hasUnlinkedSentence("Isabella flagged it [1]. More invoices may match the March order.")).toBe(true);
  });

  it("splits an answer into sentences that join back to it, each knowing whether it's cited", () => {
    const text = "It renews in March. [1] Notice runs for sixty days. Ok.";
    const parts = answerSentences(text);
    expect(parts.map((p) => p.text).join("")).toBe(text);
    expect(parts.map((p) => [p.claim, p.linked])).toEqual([[true, true], [true, false], [false, false]]);
    // a citation with no stop before it ends its sentence when the next one starts
    expect(answerSentences("Isabella reported the payment [1] This sentence cites nothing at all.").map((p) => p.linked)).toEqual([true, false]);
  });

  it("names a first name the sources hold for several people, only when it's used", () => {
    const sources = [{ fromName: "Isabella Álvarez" }, { fromName: "Isabella Rivera" }, { fromName: "isabella rivera" }, { fromName: "Isabella Cruz" }, { fromName: "Arjun Mehta" }];
    expect(sameNamePeople(sources, "What did Isabella say about the venue?")).toEqual([{ name: "Isabella", people: ["Isabella Álvarez", "Isabella Rivera", "Isabella Cruz"] }]);
    expect(sameNamePeople(sources, "What did Arjun say?")).toEqual([]);
    expect(sameNamePeople([{ fromName: "Isabella Álvarez" }, { fromName: "Isabella Álvarez" }], "Isabella")).toEqual([]);
    // an answer that names each in full has told them apart already
    expect(sameNamePeople(sources.slice(0, 2), "What did Isabella say?", "Isabella Álvarez asks… Isabella Rivera raised…")).toEqual([]);
  });
});

describe("a machine sum's amounts (plan 154)", () => {
  it("are found however the mail writes them, and flagged when no mail holds them", () => {
    expect(askOperandsMissing(["120.50", "80", "1234.56", "0.001"], ["paid 120,50 then 80.00, then 1.234,56 and BTC 0.001"])).toEqual([]);
    expect(askOperandsMissing(["7777"], ["paid 80"])).toEqual(["7777"]);
  });
});

describe("plan 162 (after ai162-r04): what the model wrote for itself never reaches the answer", () => {
  it("drops a bracket that holds a label and words, keeps citations and other brackets", () => {
    expect(cleanAnswer("She wrote on 22 October [m3], under another sender address [m9 doesn't mention it, so ignore that one].")).toBe("She wrote on 22 October [m3], under another sender address.");
    expect(cleanAnswer("Paid [m1][m2] [note]")).toBe("Paid [m1][m2] [note]");
    expect(cleanAnswer("The code [1] stays")).toBe("The code [1] stays");
  });
  it("turns a bracket of labels only into citations", () => {
    expect(cleanAnswer("Both said so [m1, m3].")).toBe("Both said so [m1][m3].");
  });
  it("drops a note still open at the end, while it streams", () => {
    expect(cleanAnswer("Isabella paid [m2] [m9 doesn't")).toBe("Isabella paid [m2]");
  });
  it("resolves what's left: no number from a note reaches a citation or a check", () => {
    const labels = new Map([["m3", 0]]);
    expect(resolveCitations("Paid on 2 May [m3] [m9 isn't about it].", labels)).toEqual({ text: "Paid on 2 May [1].", cited: [0], dropped: 0 });
  });
});

describe("plan 162 (after ai162-r04, Codex review): a streaming answer only ever grows", () => {
  const labels = new Map([["m1", 0], ["m3", 1]]);
  it("waits for a bracket's close, so a list of labels or a note is never shown half-cleaned", () => {
    const full = "Both said so [m1, m3]. A note [m9: ignore this] ends. Paid [m1].";
    let prev = "";
    for (let cut = 1; cut <= full.length; cut++) {
      const shown = askStreamText(full.slice(0, cut), labels).text;
      expect(shown.startsWith(prev.trimEnd()), `cut ${cut}: "${prev}" then "${shown}"`).toBe(true);
      expect(shown).not.toContain("m9");
      expect(shown).not.toMatch(/\[m\d/);
      prev = shown;
    }
    expect(prev).toBe("Both said so [1] [2]. A note ends. Paid [1].");
  });
  it("a bracket inside another isn't a note", () => {
    expect(cleanAnswer("Price [approx\n- item [m1]")).toBe("Price [approx\n- item [m1]");
  });
});

describe("answers over every match (plan 369)", () => {
  it("an amount that names its message is looked for there, as often as it's used", () => {
    const bySource = new Map([["m1", "Charged $100.00 on 3 Dec"], ["m2", "Charged $45.00"], ["m3", "Two items: 10.00 and 10.00"]]);
    expect(askOperandsMissing([{ value: "100", label: "m1" }, { value: "45", label: "m2" }], [], bySource)).toEqual([]);
    // one $100 can't be two receipts
    expect(askOperandsMissing([{ value: "100", label: "m1" }, { value: "100", label: "m1" }], [], bySource)).toEqual(["100"]);
    expect(askOperandsMissing([{ value: "100", label: "m2" }], ["Charged $100.00"], bySource)).toEqual(["100"]);
    // a message holding an amount twice may be added twice
    expect(askOperandsMissing([{ value: "10", label: "m3" }, { value: "10", label: "m3" }], [], bySource)).toEqual([]);
    expect(askOperandsMissing([{ value: "5", label: "m9" }], ["5"], bySource)).toEqual(["5"]);
    // unlabelled, anywhere, as before
    expect(askOperandsMissing(["45"], ["Charged $45.00"])).toEqual([]);
  });

  it("a citation past 99 is a citation when the answer has that many sources, and a number otherwise", () => {
    expect(askSpecifics("Receipts [100] [101].", ["nothing"], 120)).toEqual([]);
    expect(askSpecifics("Receipts [100].", ["nothing"])).toEqual(["100"]);
    expect(askSpecifics("Code [4921].", ["nothing"], 120)).toEqual(["4921"]);
  });

  it("a bracketed number past the answer's own sources is what it says, and links nothing (Codex review)", () => {
    expect(askSpecifics("Paid [1]. Order [42].", ["nothing"], 1)).toEqual(["42"]);
    expect(askSpecifics("Paid [1].", ["nothing"], 1)).toEqual([]);
    expect(withoutStrayCitations("Paid [1]. Order [42].", 1)).toBe("Paid [1]. Order.");
    expect(hasUnlinkedSentence(withoutStrayCitations("Your order shipped on Monday [42].", 1))).toBe(true);
  });

  it("a sentence that counts ids aloud is working, and goes from what's kept", () => {
    expect(withoutWorking("Messages from PostHog Cloud in August: m9, m10, m11.\n\nYou got 5 emails from PostHog Cloud [1] [2].")).toBe("You got 5 emails from PostHog Cloud [1] [2].");
    expect(withoutWorking("Topaz Labs messages: m1-m12 and m14-m21 are theirs. I found 20 emails [1].")).toBe("I found 20 emails [1].");
    // one id-looking word is a word: a model name, say
    expect(withoutWorking("The m2 chip model shipped [1].")).toBe("The m2 chip model shipped [1].");
    expect(withoutWorking("Paid on 3 May [1] [2].")).toBe("Paid on 3 May [1] [2].");
    // nothing but working stays as written
    expect(withoutWorking("m1, m2.")).toBe("m1, m2.");
  });

  it("an amount is its whole literal: 0.1234 is one, never 0.123 and a 4 (Codex review)", () => {
    expect(askOperandsMissing(["0.1234"], ["fee 0.1234 BTC"])).toEqual([]);
    expect(askOperandsMissing(["4"], ["fee 0.1234 BTC"])).toEqual(["4"]);
    expect(askOperandsMissing(["0.123"], ["fee 0.1234 BTC"])).toEqual(["0.123"]);
    expect(askOperandsMissing(["1234567.89"], ["total 1,234,567.89"])).toEqual([]);
  });

  it("a stream's citations stop at the cap, as the saved answer's do (Codex review)", () => {
    const labels = new Map([["m1", 0], ["m2", 1], ["m3", 2]]);
    expect(askStreamText("A [m1]. B [m2]. C [m3].", labels, 2)).toEqual({ text: "A [1]. B [2]. C.", cited: [0, 1] });
  });

  it("past what a turn keeps, a citation goes and is said", () => {
    const labels = new Map([["m1", 0], ["m2", 1], ["m3", 2]]);
    expect(resolveCitations("A [m1] B [m2] C [m3] A again [m1]", labels, 2)).toEqual({ text: "A [1] B [2] C A again [1]", cited: [0, 1], dropped: 1 });
  });

  it("anything but every match is the best few, kept or written", () => {
    expect([askReachOf("all"), askReachOf("best"), askReachOf(null), askReachOf("everything"), askReachOf(undefined)]).toEqual(["all", "best", "best", "best", "best"]);
  });
});

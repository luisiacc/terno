import { describe, expect, it } from "vitest";
import { answerPieces, LIVE_CATCH_MS, LIVE_INKS, LIVE_TICK_MS, liveBlocks, liveDone, liveMoving, livePieces, liveStep, liveText, nextShown, NO_REVEALS, revealsIn, type Live } from "./live-answer";

/** steps until it's all shown and settled, and what each step showed */
function run(text: string, from: Live = { shown: 0, seen: 0, reveals: [] }): Live[] {
  const steps: Live[] = [];
  let live = from;
  while (liveMoving(live, text) && steps.length < 100) steps.push((live = liveStep(live, text)));
  return steps;
}

describe("the answer streaming at an even pace (plan 438)", () => {
  it("lets a burst out by the step after it came, each step ending after a word and its space (Astra's code review, 3)", () => {
    const text = "one ".repeat(50);
    const steps = run(text);
    // the first step comes at once (or within a tick), the burst is all out a step later: within the cap of 75 ms
    expect(steps.findIndex((s) => s.shown === text.length)).toBe(1);
    expect(LIVE_CATCH_MS).toBeLessThanOrEqual(75);
    for (const s of steps) if (s.shown < text.length) expect(text[s.shown - 1]).toMatch(/\s/);
  });

  it("keeps up with a steady stream: what came by a step is shown by the next", () => {
    let text = "";
    let live: Live = { shown: 0, seen: 0, reveals: [] };
    let before = 0;
    for (let i = 0; i < 30; i++) {
      text += `word${i} more${i} `;
      live = liveStep(live, text);
      expect(live.shown).toBeGreaterThanOrEqual(before);
      before = text.length;
    }
  });

  it("brings each step's words to the ink in LIVE_INKS' stages, under the 100 ms cap, then stops (idle means idle)", () => {
    const steps = run("One two. ");
    const last = steps.at(-1)!;
    expect(last.reveals).toEqual([]);
    expect(liveMoving(last, "One two. ")).toBe(false);
    // a word let out at a step is in the ink LIVE_INKS.length steps later
    expect(LIVE_INKS.length * LIVE_TICK_MS).toBeLessThanOrEqual(100);
    const first = steps[0]!.reveals[0]!;
    expect(steps[1]!.reveals.find((r) => r.from === first.from)?.age).toBe(1);
  });

  it("never fades again what was shown: more text adds steps after it, a shorter one keeps what's left", () => {
    const before = run("The flight leaves Monday. ").at(-1)!;
    const more = liveStep(before, "The flight leaves Monday. The hotel ");
    expect(more.reveals).toEqual([{ from: 26, to: 36, age: 0 }]);
    // a working note taken back: nothing fades from the start, as the old fade did (Neon's council)
    const back = liveStep({ shown: 30, seen: 30, reveals: [{ from: 20, to: 30, age: 0 }] }, "The flight leaves");
    expect(back.shown).toBe(17);
    expect(back.reveals.every((r) => r.from >= 17 || r.to <= 17)).toBe(true);
    expect(back.reveals.some((r) => r.from === 0)).toBe(false);
  });

  it("starts a stream already under way at what's there, and takes one step for a word arriving alone", () => {
    expect(liveDone("abc")).toEqual({ shown: 3, seen: 3, reveals: [] });
    expect(nextShown("Hi", 0, 0)).toBe(2);
    expect(nextShown("Hi there", 8, 8)).toBe(8);
  });

  it("holds back what can't be drawn yet: half of bold's stars, a list's mark before its words", () => {
    expect(liveText("It costs *")).toBe("It costs ");
    expect(liveText("It costs **")).toBe("It costs **");
    expect(liveText("Two things:\n- ")).toBe("Two things:\n");
    expect(liveText("Two things:\n1.")).toBe("Two things:\n");
    expect(liveText("Two things:\n- Flight")).toBe("Two things:\n- Flight");
    // the finished answer's cleaning: a half-come label goes
    expect(liveText("Monday [m1")).toBe("Monday");
  });
});

describe("the streaming answer drawn as it will stand (plan 438)", () => {
  it("finds each paragraph's and item's words in the text", () => {
    const text = "Two flights:\n\n- **TAP** on Monday [1]\n- Iberia on Friday";
    const blocks = liveBlocks(text);
    expect(blocks).toEqual([
      { kind: "p", text: "Two flights:", at: 0 },
      { kind: "ul", items: [{ text: "**TAP** on Monday [1]", at: 16 }, { text: "Iberia on Friday", at: 40 }] },
    ]);
    for (const b of blocks) for (const line of b.kind === "p" ? [b] : b.items) expect(text.slice(line.at, line.at + line.text.length)).toBe(line.text);
  });

  it("draws bold while it's open, citation marks held to their word, and each step's words at their stage", () => {
    expect(livePieces("It's **£26.16 [1][2]", 0, [])).toEqual([
      { text: "It's ", bold: false },
      { text: "£26.16", bold: true },
      { text: " ", bold: false },
      { cites: [1, 2] },
    ]);
    // a step from 13 to 20 in the text, the line starting at 10: its words faint, the rest in the ink
    expect(livePieces("The hotel is booked", 10, [{ from: 20, to: 29, age: 1 }])).toEqual([
      { text: "The hotel ", bold: false },
      { text: "is booked", bold: false, ink: LIVE_INKS[1] },
    ]);
  });

  it("gives a line done fading the same empty steps each time, so it isn't drawn again", () => {
    const reveals = [{ from: 40, to: 50, age: 0 }];
    expect(revealsIn(reveals, 0, 20)).toBe(NO_REVEALS);
    expect(revealsIn(reveals, -1, 99)).toBe(NO_REVEALS);
    expect(revealsIn(reveals, 30, 15)).toEqual(reveals);
  });

  it("draws a finished line by the same reading: bold before a mark keeps its weight, a lone ** and a sourceless mark go (Astra's code review, 4 and 5)", () => {
    expect(answerPieces("On **Monday morning** [1].", 1)).toEqual([
      { text: "On ", bold: false },
      { text: "Monday morning", bold: true },
      { text: "\u202f", bold: false },
      { cites: [1] },
      { text: ".", bold: false },
    ]);
    expect(answerPieces("It costs **£5 [1]", 1)).toEqual([{ text: "It costs £5", bold: false }, { text: "\u202f", bold: false }, { cites: [1] }]);
    expect(answerPieces("Monday [1][42].", 1).filter((p) => "cites" in p)).toEqual([{ cites: [1] }]);
    expect(answerPieces("Monday [42].", 1)).toEqual([
      { text: "Monday", bold: false },
      { text: ".", bold: false },
    ]);
  });
});

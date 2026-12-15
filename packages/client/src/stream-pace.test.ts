import { describe, expect, it } from "vitest";
import { BASE_CPS, LAG_S, PACE_START, paceDone, paceStep, shownOf, type Pace } from "./stream-pace";

const FRAME = 1000 / 60;
/** frames until `ended` text is all shown, or `max` */
const run = (target: string, ended: boolean, frames: number, from: Pace = PACE_START): Pace => {
  let p = from;
  for (let i = 0; i < frames; i++) p = paceStep(p, target, FRAME, ended);
  return p;
};

describe("plan 462 §4: the stream's pace", () => {
  it("lets text out at an unhurried rate at rest, a whole word at a time", () => {
    const target = "Hi Marta, Thursday at 10 works for me. I've attached the signed lease and a copy of my ID.";
    const p = run(target, false, 15); // a quarter second
    expect(p.budget).toBeGreaterThan(0);
    // a few dozen characters a second, not the whole burst at once
    expect(p.budget).toBeLessThan(target.length);
    const shown = shownOf(p, target, false);
    expect(target.startsWith(shown)).toBe(true);
    // never half a word
    expect(shown === "" || target[shown.length] === " ").toBe(true);
  });

  it("speeds up with the backlog, so it's never far behind what arrived", () => {
    const burst = "word ".repeat(200);
    const p = run(burst, false, 30); // half a second
    // far more than the resting rate would give
    expect(p.budget).toBeGreaterThan(BASE_CPS * 0.5 * 2);
    // and within the lag of the rate it runs at
    expect(burst.length - p.budget).toBeLessThan(burst.length);
    const after = run(burst, false, 120, p);
    expect(burst.length - after.budget).toBeLessThan(BASE_CPS * LAG_S + 1);
  });

  it("a word still arriving waits for its end; once the stream ends, the rest shows whole", () => {
    const partial = "Thanks, Mar";
    const p = run(partial, false, 120);
    expect(shownOf(p, partial, false)).toBe("Thanks,");
    expect(shownOf(p, partial, true)).toBe(partial);
  });

  it("a new line goes out with the word after it, never on its own", () => {
    const target = "Hi Marta,\n\nThursday works.";
    const p = { budget: 10.5 };
    expect(shownOf(p, target, false)).toBe("Hi Marta,");
  });

  it("an ended stream runs out within about 300 ms, to the final text exactly", () => {
    const final = "x ".repeat(400);
    let p = run(final, false, 6);
    let frames = 0;
    while (!paceDone(p, final, true) && frames < 100) {
      p = paceStep(p, final, FRAME, true);
      frames++;
    }
    expect(frames * FRAME).toBeLessThanOrEqual(320);
    expect(shownOf(p, final, true)).toBe(final);
  });

  it("a long unbroken word shows whole once it's in, and a stalled frame doesn't leap", () => {
    const url = "https://example.com/" + "a".repeat(120);
    const p = run(url, false, 600);
    expect(shownOf(p, url, false)).toBe("");
    expect(shownOf(p, url, true)).toBe(url);
    // a frame of a second (the app was busy) counts as a tenth
    expect(paceStep(PACE_START, "word ".repeat(100), 1000, false).budget).toBeLessThan(paceStep(PACE_START, "word ".repeat(100), 101, false).budget + 1);
  });

  it("a final text shorter than the budget (the result corrected the stream) is shown as the final text", () => {
    expect(paceStep({ budget: 50 }, "short", FRAME, true)).toEqual({ budget: 5 });
    expect(shownOf({ budget: 5 }, "short", true)).toBe("short");
  });
});

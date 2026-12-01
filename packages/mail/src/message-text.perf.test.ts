/**
 * Plan 322's gate: choosing a message's text parses its HTML when a plain part is there too, in the incoming worker,
 * whose job deadline is 30 s. Deep nesting is the parser's worst case (it grows with the square of the depth), so
 * HTML of exactly the compared bound, nested all the way down, must stay far inside that deadline. Best of three
 * rounds (a busy machine slows a round, a regression slows them all).
 */
import { expect, it } from "vitest";
import { COMPARED_HTML_MAX, messageText } from "./visible-mail-text";

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");

it("compares the deepest HTML at the bound in a few seconds, well inside the worker's 30 s job deadline", async () => {
  const inner = "<p>Thursday 3 December</p>";
  const depth = Math.floor((COMPARED_HTML_MAX - inner.length) / "<div></div>".length);
  const html = "<div>".repeat(depth) + inner + "</div>".repeat(depth);
  expect(html.length).toBeLessThanOrEqual(COMPARED_HTML_MAX);
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    const started = performance.now();
    expect(await messageText("Booked", html)).toBe("Thursday 3 December");
    best = Math.min(best, performance.now() - started);
  }
  expect(best).toBeLessThan(6000 * MULT);
}, 120_000);

it("a long plain part is read only as far as the choice needs: its first words settle it", async () => {
  const plain = "alpha beta gamma " + "café ".repeat(1_000_000);
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    const started = performance.now();
    expect(await messageText(plain, "<p>alpha beta gamma</p>")).toBe(plain);
    best = Math.min(best, performance.now() - started);
  }
  // folding all five million units took about 100 ms; one segment is a fraction of that
  expect(best).toBeLessThan(25 * MULT);
}, 60_000);

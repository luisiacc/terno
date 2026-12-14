import { expect, it } from "vitest";
import { CODE_TEXT_MAX, findCode } from "./codes";

// plans 72, 452: a code is read once per message when its text arrives: linear, whatever the text
const time = (run: () => void) => { run(); const start = performance.now(); run(); return performance.now() - start; };

it("stays linear on long or hostile text, in the subject and in the body", () => {
  // Codex review round 2 (plan 72): every code against every word was quadratic
  const shapes = ["code 123456;".repeat(20_000), " ".repeat(200_000), "1 ".repeat(100_000), `code ${"1 ".repeat(100_000)}`, "<".repeat(200_000)];
  for (const hostile of shapes) expect(time(() => void findCode(hostile, hostile)), `${hostile.slice(0, 12)}…, ${hostile.length}`).toBeLessThan(250);
});

it("four- and eight-digit numbers near many words: every gap measured once (plan 452)", () => {
  // an empty subject, so the body is read; its candidates inside the part findCode reads
  const fill = (unit: string) => unit.repeat(Math.floor(CODE_TEXT_MAX / unit.length));
  for (const [body, found] of [
    [fill("code 4829;"), "4829"],
    [`code ${fill("4829 \n\n ")}`, null],
    [`${fill("code ").slice(0, CODE_TEXT_MAX - 10)}4829`, "4829"],
    [`code${"\n".repeat(CODE_TEXT_MAX - 10)}4829`, "4829"],
    [fill("code 4829; 1307, 2026, $ 1250, ****4242; "), "4829"],
  ] as const) {
    expect(findCode("", body), body.slice(0, 20)).toBe(found);
    expect(time(() => void findCode("", body)), `${body.slice(0, 12)}…, ${body.length}`).toBeLessThan(100);
  }
});

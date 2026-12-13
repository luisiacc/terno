/** Plan 433 (Codex review): the attachment scan stays linear on a paste of blank lines (a sentence start was walked again from every break). */
import { expect, it } from "vitest";
import { ATTACH_SCAN_LIMIT, mentionsAttachment } from "./before-send";

it("the attachment scan reads a body full of blank lines in linear time", () => {
  const time = (n: number) => {
    const text = "Thanks for the attached file" + "\n".repeat(n);
    const t0 = performance.now();
    expect(mentionsAttachment(text)).toBe(false);
    return performance.now() - t0;
  };
  time(1000);
  const small = Math.min(time(ATTACH_SCAN_LIMIT / 4), time(ATTACH_SCAN_LIMIT / 4));
  const big = Math.min(time(ATTACH_SCAN_LIMIT), time(ATTACH_SCAN_LIMIT));
  expect(big).toBeLessThan(20);
  // 4× the text: ~4× the time (it was ~16×)
  expect(big).toBeLessThan(Math.max(small, 1) * 9);
});

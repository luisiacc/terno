/** Plan 433 (Codex review): the attachment scan stays linear on what a paste can hold: blank lines, indentation, punctuation. */
import { expect, it } from "vitest";
import { ATTACH_SCAN_LIMIT, mentionsAttachment } from "./before-send";

// each `n` characters long, within what's read (past the limit nothing more is)
it.each([
  ["blank lines", (n: number) => "Thanks for the attached file" + "\n".repeat(n - 28)],
  ["spaces", (n: number) => " ".repeat(n - 25) + "Thanks for the attachment"],
  ["colons", (n: number) => "a:".repeat((n - 22) / 2) + " the file is attached"],
  ["one long sentence", (n: number) => "the file ".repeat(Math.floor((n - 11) / 9)) + "is attached"],
])("the attachment scan reads %s in linear time", (_, body) => {
  const time = (n: number) => {
    const text = body(n);
    const t0 = performance.now();
    mentionsAttachment(text);
    return performance.now() - t0;
  };
  time(1000);
  const small = Math.min(time(ATTACH_SCAN_LIMIT / 4), time(ATTACH_SCAN_LIMIT / 4));
  const big = Math.min(time(ATTACH_SCAN_LIMIT), time(ATTACH_SCAN_LIMIT));
  expect(big).toBeLessThan(20);
  // 4× the text: ~4× the time (it was ~16×)
  expect(big).toBeLessThan(Math.max(small, 1) * 9);
});

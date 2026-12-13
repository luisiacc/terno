// @vitest-environment node
/** Plan 444: the three sounds are what the owner asked for: one tap each, every file under 80 ms. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const dir = join(import.meta.dirname, "../../assets/ui-sounds");

it.each(["click", "menu", "button"])("%s.wav is mono 44.1 kHz 16-bit PCM, under 80 ms", (name) => {
  const b = readFileSync(join(dir, `${name}.wav`));
  expect(b.toString("ascii", 0, 4)).toBe("RIFF");
  expect(b.readUInt16LE(20)).toBe(1); // PCM
  expect(b.readUInt16LE(22)).toBe(1); // mono
  expect(b.readUInt32LE(24)).toBe(44100);
  expect(b.readUInt16LE(34)).toBe(16);
  const seconds = b.readUInt32LE(40) / 2 / 44100;
  expect(seconds).toBeGreaterThan(0.03);
  expect(seconds).toBeLessThan(0.08);
});

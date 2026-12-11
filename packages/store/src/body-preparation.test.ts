import { expect, it } from "vitest";
import { BODY_PART_UNITS } from "./body-parts";
import { inThreadBodyPreparationFactory, prepareBodyTokens } from "./body-preparation";

async function words(text: string | string[]): Promise<string[]> {
  let all = "";
  for await (const part of prepareBodyTokens(text, async () => {}, inThreadBodyPreparationFactory)) all += String.fromCharCode(...part);
  return all.split("\0").filter(Boolean);
}

it("plan 376: prepares a body on the caller's thread as the worker does, folding Latin accents and case", async () => {
  expect(await words("Café, ÑANDÚ über 東京 2026")).toEqual(["cafe", "nandu", "uber", "東京", "2026"]);
});

it("plan 376: a body longer than one part comes back whole, its parts joined in order", async () => {
  const text = "alpha beta ".repeat(Math.ceil((BODY_PART_UNITS * 2.5) / 11));
  const got = await words(text);
  expect(got.length).toBe(text.split(" ").filter(Boolean).length);
  expect(got.slice(0, 3)).toEqual(["alpha", "beta", "alpha"]);
});

it("plan 376: nothing reaches the parent once terminated", async () => {
  const seen: unknown[] = [];
  const worker = inThreadBodyPreparationFactory((v) => seen.push(v), () => seen.push("failed"));
  worker.post({ type: "part", value: Uint16Array.from([97]) }, []);
  await worker.terminate();
  await new Promise((r) => setTimeout(r, 5));
  expect(seen).toEqual([]);
});

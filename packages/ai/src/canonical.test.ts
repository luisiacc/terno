/** Plan 320 (§1.2): the first request a structured task sends, and its identity across devices. */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { canonicalRequest, requestDigest } from "./canonical";
import { firstRequest, runStructured, type StructuredTask } from "./ladder";
import type { CompletionRequest } from "./types";

const task = (over: Partial<StructuredTask<{ ok: boolean }, boolean>> = {}): StructuredTask<{ ok: boolean }, boolean> => ({
  system: "Read the mail.",
  cache: true,
  systemTail: "It came Monday.",
  promptHead: "<labels>a</labels>",
  prompt: "<mail>hello</mail>",
  schema: { name: "probe", zod: z.object({ ok: z.boolean() }) },
  validate: (w) => ({ ok: true, value: w.ok }),
  example: { ok: true },
  maxTokens: 100,
  effort: "low",
  ...over,
});

describe("firstRequest", () => {
  it("is exactly what runStructured sends first, in every output mode", async () => {
    for (const output of ["json_schema", "json_object", "text"] as const) {
      const sent: CompletionRequest[] = [];
      const t = task();
      await runStructured({ complete: async (r) => (sent.push(r), { text: '{"ok":true}', stop: "end" }) }, t, { output, signal: new AbortController().signal, priority: { promoted: false, onPromote: () => () => {} } });
      const { signal: _s, priority: _p, ...asSent } = sent[0]!;
      expect(asSent).toEqual(firstRequest(t, output));
    }
  });
});

describe("canonicalRequest", () => {
  const of = (over: Partial<StructuredTask<{ ok: boolean }, boolean>> = {}, output: "json_schema" | "text" = "json_schema") => canonicalRequest(firstRequest(task(over), output));

  it("leaves out the cache marks but keeps the blocks' boundaries", () => {
    expect(of({ cache: false, systemTail: "It came Monday." })).toBe(of());
    // the same characters cut differently are another request: a server reads its blocks as parts
    expect(of({ promptHead: undefined, prompt: "<labels>a</labels>\n\n<mail>hello</mail>" })).not.toBe(of());
  });

  it("half an emoji is keyed as the U+FFFD that's sent, so requests sent alike share one key (plan 365)", async () => {
    const cut = firstRequest(task({ prompt: "<mail>hi \uD83C</mail>" }), "json_schema");
    const sent = firstRequest(task({ prompt: "<mail>hi \uFFFD</mail>" }), "json_schema");
    expect(canonicalRequest(cut)).toBe(canonicalRequest(sent));
    expect(await requestDigest(cut)).toBe(await requestDigest(sent));
    // a whole emoji is its own text
    expect(of({ prompt: "<mail>hi 🎂</mail>" })).not.toBe(canonicalRequest(sent));
  });

  it("changes with every field the model reads, and only those", () => {
    const base = of();
    for (const over of [{ system: "Read it." }, { systemTail: "It came Tuesday." }, { prompt: "<mail>hi</mail>" }, { maxTokens: 101 }, { effort: "medium" as const }, { reasoningEffort: "low" as const }, { verbosity: "low" as const }, { schema: { name: "probe2", zod: z.object({ ok: z.boolean() }) } }, { schema: { name: "probe", zod: z.object({ ok: z.boolean(), why: z.string() }) } }]) expect(of(over), JSON.stringify(Object.keys(over))).not.toBe(base);
    expect(of({}, "text")).not.toBe(base);
    // what's checked after the answer isn't sent
    expect(of({ validate: () => ({ ok: false, error: "no" }), example: { ok: false } })).toBe(base);
  });

  it("hashes to the same SHA-256 for the same request", async () => {
    const digest = await requestDigest(firstRequest(task(), "json_schema"));
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await requestDigest(firstRequest(task(), "json_schema"))).toBe(digest);
  });
});

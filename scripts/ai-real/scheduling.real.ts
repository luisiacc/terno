import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { describe, it } from "vitest";
import { SCHEDULING_CLAUDE_MODEL, SCHEDULING_OPENAI_MODEL, type SchedulingReading } from "@terno/core";
import { realTasks, spendReport, targetFrom, type RealTarget } from "./harness";
import { casesOf, eventOf, mark, messagesOf, rulesOf, settled, shown, ZONE } from "./scheduling-score";

/**
 * Plan 511: what the test team's emails arrange, read by the two small models beside the rules. Fictional mail only.
 *
 *   TERNO_AI_REAL=1 TERNO_AI_LEDGER=/tmp/terno-ai/scheduling-<date>.jsonl TERNO_AI_ENV_FILE=<main checkout>/.env \
 *     pnpm exec vitest run --config vitest.real.config.ts scripts/ai-real/scheduling.real.ts
 *
 * SCHEDULING_MODELS (comma-separated `provider:model`, or `none` for the rules alone), SCHEDULING_ONLY (ids), SCHEDULING_CASES (a file) and SCHEDULING_OUT.
 */
const APP: RealTarget[] = [
  { provider: "openai", model: SCHEDULING_OPENAI_MODEL },
  { provider: "anthropic", model: SCHEDULING_CLAUDE_MODEL },
];
const targets = process.env.SCHEDULING_MODELS === "none" ? [] : process.env.SCHEDULING_MODELS ? process.env.SCHEDULING_MODELS.split(",").map((m) => targetFrom(m.trim(), APP[0]!)) : APP;
const only = process.env.SCHEDULING_ONLY?.split(",");
const CASES = casesOf(process.env.SCHEDULING_CASES ?? "scripts/ai-real/corpus/scheduling/round3.json").filter((c) => !only || only.includes(c.id));
const OUT = process.env.SCHEDULING_OUT ?? "/tmp/terno-ai/scheduling.json";
const AT_ONCE = 16;

describe("what an email arranges", () => {
  it("is read by the models on the test team's emails", { timeout: 900_000 }, async () => {
    const results: Record<string, object> = {};
    const rules = CASES.map((c) => {
      const { said, unclear } = rulesOf(c);
      const got = shown(c, said);
      return { id: c.id, want: c.want, got, mark: mark(c, got), unclear, said };
    });
    results.rules = { summary: Object.fromEntries(["right", "asked", "missed", "wrong"].map((m) => [m, rules.filter((r) => r.mark === m).length])), rows: rules };
    await Promise.all(targets.map(async (target) => {
      const tasks = realTasks(target, `scheduling:${target.provider}`);
      const rows: { id: string; want: string; got: string; mark: string; ms: number; reading: SchedulingReading | null; error?: string }[] = [];
      const queue = [...CASES];
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (let c = queue.shift(); c; c = queue.shift()) {
          const started = Date.now();
          const event = eventOf(c);
          const messages = messagesOf(c);
          let reading: SchedulingReading | null = null;
          let error: string | undefined;
          try {
            reading = await tasks.readScheduling({ subject: c.subject, zone: ZONE, events: event ? [event] : [], messages: messages.map((m, i) => ({ ...m, from: c.messages[i]!.from })) });
          } catch (e) {
            error = e instanceof Error ? e.message : String(e);
          }
          const { said, doubt } = settled(c, reading);
          const got = shown(c, said, doubt === null);
          rows.push({ id: c.id, want: c.want, got, mark: mark(c, got), ms: Date.now() - started, reading, ...(error && { error }) });
        }
      }));
      const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
      const count = (m: string) => rows.filter((r) => r.mark === m).length;
      // as the app shows it: the rules, and the AI where they can't settle it
      const app = rules.map((r) => (r.unclear ? rows.find((x) => x.id === r.id)! : r).mark);
      results[`${target.provider}:${target.model}`] = { summary: { app: Object.fromEntries(["right", "asked", "missed", "wrong"].map((m) => [m, app.filter((x) => x === m).length])), cases: rows.length, right: count("right"), asked: count("asked"), missed: count("missed"), wrong: count("wrong"), errors: rows.filter((r) => r.error).length, medianMs: ms[ms.length >> 1], p95Ms: ms[Math.floor(ms.length * 0.95)] }, rows };
    }));
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, JSON.stringify({ spend: spendReport(), results }, null, 1));
    for (const [name, r] of Object.entries(results)) console.log(name, JSON.stringify((r as { summary: object }).summary));
    console.log(spendReport());
  });
});

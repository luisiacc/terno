/** Plan 292 (revision 3): the written demo mailbox seeds into SQLite whole: every message its own row, threads as written. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { demoRegistry } from "@terno/mail";
import { demoCorpusDataset } from "@terno/mock-data";
import { DEMO_CORPUS_DIR, readCorpusSources } from "@terno/mock-data/corpus-node";
import { afterAll, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { corpusRevisionProblem, DEMO_CORPUS_REVISION_KEY, demoEditionOf, seedDemo } from "./demo";
import { seedDemoCalendar } from "./demo-calendar";

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
function backend(now = Date.now) {
  const dir = mkdtempSync(join(tmpdir(), "terno-demo-corpus-"));
  const b = new Backend({ dbPath: join(dir, "u.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, now });
  cleanups.push(async () => {
    await b.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  return b;
}
const { sources, manifest, revision } = readCorpusSources(DEMO_CORPUS_DIR);
const dataset = demoCorpusDataset(sources);

it("keeps every message its own row and every written thread one thread (no id reused, headers chained)", async () => {
  const { messageCount, threadCount } = await backend().store.dev.seed(dataset, { now: Date.parse(sources.world.anchor) });
  expect(messageCount).toBe(dataset.messages.length);
  // each written thread is one thread; machine mail and spam are one message a thread
  expect(threadCount).toBe(sources.threads.length + dataset.messages.filter((m) => m.bulk).length);
});

it("seeds as the demo does: its rule, its record and revision (plan 329), and his mail in Sent on the accounts he wrote from", async () => {
  const b = backend(() => Date.UTC(2026, 9, 22, 16)); // demoai
  expect(await seedDemo(b.store, { mailbox: () => ({ dataset, rule: manifest!.rule, learningSender: manifest!.learningSender, revision }) })).toBe(true);
  expect(await demoEditionOf(b.store)).toBe("corpus");
  await seedDemoCalendar(b);
  expect(await b.store.settings.get<string | null>(DEMO_CORPUS_REVISION_KEY, null)).toBe(revision);
  // the window hears it from its own backend (the site's pictures check it there), an agent never does
  const heard = async (origin: "renderer" | "mcp") => {
    const [c, server] = createMemoryTransportPair();
    b.connect(server, { clientId: origin, origin });
    const client = new RpcClient(c);
    try {
      if (origin === "renderer") {
        const { calendars } = await client.call("calendar.state", {});
        const week = await client.call("calendar.range", { fromMs: Date.UTC(2026, 9, 19), toMs: Date.UTC(2026, 9, 26) });
        const schedule = await client.call("calendar.range", { fromMs: Date.UTC(2026, 9, 10), toMs: Date.UTC(2026, 10, 9) });
        expect(new Set(schedule.map((e) => e.eventId)).size).toBeGreaterThanOrEqual(100);
        expect(calendars.map((c) => c.name).sort()).toEqual(["Acme Studio", "Freelance", "Personal", "Projects", "Team calendar", "iCloud"]);
        const studio = calendars.find((c) => c.name === "Acme Studio")!;
        expect(calendars.filter((c) => c.accountId === studio.accountId)).toHaveLength(3);
        for (const c of calendars) {
          expect(c).toMatchObject({ visible: true, writable: c.name !== "Team calendar", source: c.name === "iCloud" ? "local" : "google" });
          expect(week.some((e) => e.calendarId === c.id)).toBe(true);
        }
      }
      return (await client.call("app.bootstrap", {})).demoCorpus;
    } finally {
      client.close();
    }
  };
  expect(await heard("renderer")).toBe(revision);
  expect(await heard("mcp")).toBeNull();
  expect((await b.store.filters.list()).map((f) => f.name)).toEqual([manifest!.rule.name]);
  for (const a of await b.store.accounts.list()) {
    const sent = await b.store.threads.list({ view: "sent", accountId: a.id, limit: 5 });
    expect(sent.items.length, a.email).toBeGreaterThan(0);
  }
});

it("takes a written demo profile only at the sources' own revision (plan 329, revision 7)", () => {
  expect(corpusRevisionProblem(revision, revision)).toBeNull();
  expect(corpusRevisionProblem("0badf00d", revision)).toMatch(/older written mailbox \(revision 0badf00d.*--fresh/);
  expect(corpusRevisionProblem(null, revision)).toMatch(/before revisions were recorded.*--fresh/);
});

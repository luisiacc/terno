import { plaintextCipher } from "@terno/backend/portable";
import { demoFeedProblems } from "@terno/backend/demo";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { nodePlatform, nodeSqliteDriver, sqlDb } from "@terno/db";
import { mobileRegistry } from "@terno/mail/mobile";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { startEngine, type EngineOptions } from "../host/engine";
import { DEMO_CORPUS_GZ } from "./corpus";
import { demoSeedStopped, readCorpus, seedPhoneDemo } from "./seed";

const dir = mkdtempSync(join(tmpdir(), "terno-phone-demo-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const zone = process.env.TZ;
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const corpus = readCorpus(DEMO_CORPUS_GZ);

/** the phone's engine options on Node SQLite, seeding the shipped corpus at `now` (connect.ts's, but for the native glue) */
function options(path: string, now: () => number, extra: Partial<EngineOptions> = {}): EngineOptions & { reads: number } {
  const o: EngineOptions & { reads: number } = {
    reads: 0,
    driver: nodeSqliteDriver,
    path,
    platform: nodePlatform,
    cipher: async () => plaintextCipher,
    providers: mobileRegistry({ receiver: async () => { throw new Error("no sign-in in this test"); } }),
    version: "0.1.0-test",
    demoAi: true,
    seed: (_store, backend) => seedPhoneDemo(backend, () => (o.reads++, corpus), now()),
    stale: demoSeedStopped,
    discard: () => {
      for (const f of [path, `${path}-wal`, `${path}-shm`]) rmSync(f, { force: true });
    },
    ...extra,
  };
  return o;
}

const todayOf = async (client: RpcClient) => client.call("today.list", { held: [], history: { through: null } });

describe("plan 376 §5: the phone's demo on its engine", () => {
  it("seeds the shipped corpus moved to today, with \"What matters\" written as the build checked it, once", async () => {
    const o = options(join(dir, "demo.db"), Date.now);
    const [clientSide, serverSide] = createMemoryTransportPair();
    const engine = await startEngine(o, serverSide);
    expect(engine.seeded).toBe(true);
    const client = new RpcClient(clientSide);
    const today = await todayOf(client);
    expect(demoFeedProblems(today)).toEqual([]);
    // Astra's review of step 4 (5): a row's own words name no date, which its moved day would contradict
    const dated = /\b(january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\b|\b\d{1,2}(st|nd|rd|th)\b/i;
    const texts = today.sections.flatMap((x) => x.items.map((i) => i.why.text ?? ""));
    expect(texts.filter((t) => t).length).toBeGreaterThan(10);
    expect(texts.filter((t) => dated.test(t))).toEqual([]);
    // the newest mail, from the afternoon before the corpus's morning (16:30 in London), came yesterday at 16:30 here
    const newest = Math.max(...corpus.dataset.messages.map((m) => m.date));
    const page = await client.call("threads.list", { view: "all" });
    const latest = Math.max(...page.items.map((t) => t.lastDate));
    const now = new Date();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 16, 30).getTime();
    expect([new Date(newest).toISOString(), new Date(latest).toString()]).toEqual(["2026-10-22T15:30:00.000Z", new Date(yesterday).toString()]);
    await engine.stop();

    // a second launch reads no corpus and seeds nothing
    const again = await startEngine(o, createMemoryTransportPair()[1]);
    expect(again.seeded).toBe(false);
    expect(o.reads).toBe(1);
    await again.stop();
  }, 60_000);

  it("Astra's review of step 4 (1): a first launch the app ended part way is made again, whole, on the next", async () => {
    const path = join(dir, "stopped.db");
    // the app ends as the feed is written: after the mail, the settings and the checked marks
    const ended = options(path, Date.now, {
      seed: (_store, backend) => seedPhoneDemo({ store: backend.store, settingsCommands: backend.settingsCommands, today: { changed: () => { throw new Error("the app ended"); } } }, () => corpus, Date.now()),
    });
    await expect(startEngine(ended, createMemoryTransportPair()[1])).rejects.toThrow("the app ended");

    let discarded = 0;
    const o = options(path, Date.now);
    const discard = o.discard!;
    const [clientSide, serverSide] = createMemoryTransportPair();
    const engine = await startEngine({ ...o, discard: () => (discarded++, discard()) }, serverSide);
    expect([discarded, engine.seeded]).toEqual([1, true]);
    expect(demoFeedProblems(await todayOf(new RpcClient(clientSide)))).toEqual([]);
    await engine.stop();
  }, 60_000);

  it("Astra's review of step 4 (6): a day's deadline stays on its day when a first launch late at night meets a missing hour", async () => {
    // Nuuk's clocks go forward at 23:00 on Saturday 27 March 2027; a seed at 23:30 the evening before
    process.env.TZ = "America/Nuuk";
    const now = new Date(2027, 2, 26, 23, 30).getTime();
    const engine = await startEngine(options(join(dir, "nuuk.db"), () => now), createMemoryTransportPair()[1]);
    const row = sqlDb(engine.store).get<{ due_day: string }>("SELECT due_day FROM dated_items WHERE text LIKE 'Autumn Handicap%'");
    expect(row?.due_day).toBe("2027-03-27");
    await engine.stop();
  }, 60_000);
});

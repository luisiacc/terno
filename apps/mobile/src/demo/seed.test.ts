import { plaintextCipher } from "@terno/backend/portable";
import { demoFeedProblems } from "@terno/backend/demo";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { nodePlatform, nodeSqliteDriver } from "@terno/db";
import { mobileRegistry } from "@terno/mail/mobile";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { startEngine } from "../host/engine";
import { DEMO_CORPUS_GZ } from "./corpus";
import { readCorpus, seedPhoneDemo } from "./seed";

const dir = mkdtempSync(join(tmpdir(), "terno-phone-demo-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("plan 376 §5: the phone's demo on its engine", () => {
  it("seeds the shipped corpus moved to today, with \"What matters\" written as the build checked it, once", async () => {
    const corpus = readCorpus(DEMO_CORPUS_GZ);
    let reads = 0;
    const read = () => (reads++, corpus);
    const [clientSide, serverSide] = createMemoryTransportPair();
    const options = {
      driver: nodeSqliteDriver,
      path: join(dir, "demo.db"),
      platform: nodePlatform,
      cipher: async () => plaintextCipher,
      providers: mobileRegistry({ receiver: async () => { throw new Error("no sign-in in this test"); } }),
      version: "0.1.0-test",
      demoAi: true,
      seed: (store: Parameters<typeof seedPhoneDemo>[0], backend: Parameters<typeof seedPhoneDemo>[1]) => seedPhoneDemo(store, backend, read, Date.now()),
    };
    const engine = await startEngine(options, serverSide);
    expect(engine.seeded).toBe(true);
    const client = new RpcClient(clientSide);
    const today = await client.call("today.list", { held: [], history: { through: null } });
    expect(demoFeedProblems(today)).toEqual([]);
    // the newest mail, from the afternoon before the corpus's morning (16:30 in London), came yesterday at 16:30 here
    const boot = await client.call("app.bootstrap", {});
    expect(boot.accounts.length).toBeGreaterThan(0);
    const newest = Math.max(...corpus.dataset.messages.map((m) => m.date));
    const page = await client.call("threads.list", { view: "all" });
    const latest = Math.max(...page.items.map((t) => t.lastDate));
    const now = new Date();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 16, 30).getTime();
    expect([new Date(newest).toISOString(), new Date(latest).toString()]).toEqual(["2026-10-22T15:30:00.000Z", new Date(yesterday).toString()]);
    await engine.stop();

    // a second launch reads no corpus and seeds nothing
    const again = await startEngine(options, createMemoryTransportPair()[1]);
    expect(again.seeded).toBe(false);
    expect(reads).toBe(1);
    await again.stop();
  }, 60_000);
});

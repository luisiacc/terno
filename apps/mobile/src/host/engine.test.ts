import { plaintextCipher } from "@terno/backend/portable";
import { seedDemo } from "@terno/backend/demo";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { nodePlatform, nodeSqliteDriver } from "@terno/db";
import { mobileRegistry } from "@terno/mail/mobile";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { startEngine, type EngineOptions } from "./engine";

const dir = mkdtempSync(join(tmpdir(), "terno-phone-engine-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const options = (path: string, extra: Partial<EngineOptions> = {}): EngineOptions => ({
  driver: nodeSqliteDriver,
  path,
  platform: nodePlatform,
  cipher: async () => plaintextCipher,
  providers: mobileRegistry({ receiver: async () => { throw new Error("no sign-in in this test"); } }),
  version: "0.1.0-test",
  ...extra,
});

describe("plan 376: the phone's engine", () => {
  it("answers the screens' first calls, made while it was still opening, and seeds a new mailbox once", async () => {
    const [clientSide, serverSide] = createMemoryTransportPair();
    const client = new RpcClient(clientSide);
    // the screens ask before the engine exists (connect.ts hands them the transport at once)
    const asked = client.call("app.bootstrap", {});
    const path = join(dir, "seeded.db");
    let seeds = 0;
    const seed = async (store: Parameters<NonNullable<EngineOptions["seed"]>>[0]) => (seeds++, seedDemo(store, { threads: 40, accounts: 2 }));
    const engine = await startEngine(options(path, { seed }), serverSide);
    expect(engine.seeded).toBe(true);
    const boot = await asked;
    expect(boot.host).toMatchObject({ kind: "mobile", capabilities: { imap: false, backgroundSync: true } });
    expect(boot.accounts).toHaveLength(2);
    await engine.stop();

    // a second start finds the mailbox: the seed is asked, and seeds nothing
    const [c2, s2] = createMemoryTransportPair();
    const again = await startEngine(options(path, { seed }), s2);
    expect(again.seeded).toBe(false);
    expect(seeds).toBe(2);
    expect((await new RpcClient(c2).call("app.bootstrap", {})).accounts).toHaveLength(2);
    await again.stop();
  });

  it("a mailbox that can't open fails the start and leaves nothing open", async () => {
    const [, serverSide] = createMemoryTransportPair();
    await expect(startEngine(options(join(dir, "missing", "deeper", "x.db")), serverSide)).rejects.toThrow();
    const failing = startEngine(options(join(dir, "cipher.db"), { cipher: async () => { throw new Error("no key store"); } }), serverSide);
    await expect(failing).rejects.toThrow("no key store");
    // the store it opened was closed: the file opens again at once
    const [, s3] = createMemoryTransportPair();
    const reopened = await startEngine(options(join(dir, "cipher.db")), s3);
    await reopened.stop();
  });
});

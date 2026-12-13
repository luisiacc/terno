import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { afterEach, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "terno-sent-files-"));
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: demoRegistry, now: () => Date.UTC(2026, 11, 12), autoSync: false });
  await backend.store.ready;
  const connect = (origin: "renderer" | "dev" | "mcp") => {
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: origin, origin });
    return new RpcClient(c);
  };
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  const accountId = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown", providerConfig: {} }).id;
  return { backend, connect, accountId };
}

it("plan 434: the renderer's alone, one look at a time (the next waits its turn, past four it's refused), never in the slots the user's file reads share", async () => {
  const { backend, connect, accountId } = await setup();
  const renderer = connect("renderer");
  const request = { accountId, replyTo: 1, threadId: 1, limit: 50 };
  expect(await renderer.call("attachments.sentFiles", request)).toEqual({ sent: [] });
  await expect(connect("dev").call("attachments.sentFiles", request)).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(connect("mcp").call("attachments.sentFiles", request)).rejects.toMatchObject({ code: "FORBIDDEN" });
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  let running = 0, most = 0;
  const real = backend.store.attachments.sentFiles.bind(backend.store.attachments);
  const spy = vi.spyOn(backend.store.attachments, "sentFiles").mockImplementation(async (p) => {
    most = Math.max(most, ++running);
    try { if (spy.mock.calls.length === 1) await held; return await real(p); } finally { running--; }
  });
  const first = renderer.call("attachments.sentFiles", request);
  await new Promise((r) => setTimeout(r, 10));
  // another window's look waits for the first (Codex code review: it was refused, and read as nothing sent); a sixth is refused
  const waiting = [1, 2, 3, 4].map(() => renderer.call("attachments.sentFiles", request));
  await expect(renderer.call("attachments.sentFiles", request)).rejects.toMatchObject({ code: "UNAVAILABLE" });
  // two file reads still go while the look runs (each refused for its unknown asset, not for being busy)
  for (const read of [renderer.call("attachments.info", { accountId, assetId: crypto.randomUUID() }), renderer.call("attachments.info", { accountId, assetId: crypto.randomUUID() })]) {
    await expect(read).rejects.not.toMatchObject({ code: "UNAVAILABLE" });
  }
  release();
  expect(await first).toEqual({ sent: [] });
  for (const w of waiting) expect(await w).toEqual({ sent: [] });
  expect(most).toBe(1);
});

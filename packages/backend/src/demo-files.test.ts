/** plan 366: `--demo-files`' conversation keeps its attachments' bytes, so they open and save as a synced message's do. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ATTACHMENT_CHUNK } from "@terno/core";
import { demoRegistry } from "@terno/mail";
import { demoFiles } from "@terno/mock-data";
import { afterEach, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { seedDemo } from "./demo";
import { DEMO_FILES_KEY, DEMO_FILES_SUBJECT, seedDemoFiles } from "./demo-files";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function demoBackend(accounts: number) {
  const dir = mkdtempSync(join(tmpdir(), "terno-demo-files-"));
  const backend = new Backend({ dbPath: join(dir, "u.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false });
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await seedDemo(backend.store, { threads: 30, accounts });
  return backend;
}

it("never adds to a real account: only the demo mailbox's, even when a real one comes first (Codex review)", async () => {
  const backend = await demoBackend(2);
  const [first, second] = await backend.store.accounts.list();
  // a profile used without --demo too: its first account is a real one
  await backend.store.accounts.setProviderConfig(first!.id, {});
  expect(await seedDemoFiles(backend.store, Date.now())).toBe(true);
  const top = async (accountId: number) => (await backend.store.threads.list({ view: "inbox", accountId, limit: 1 })).items[0]!.subject;
  expect(await top(second!.id)).toBe(DEMO_FILES_SUBJECT);
  expect(await top(first!.id)).not.toBe(DEMO_FILES_SUBJECT);

  // only real accounts: nothing is added, and a later demo profile still can be
  const real = await demoBackend(1);
  await real.store.accounts.setProviderConfig((await real.store.accounts.list())[0]!.id, {});
  expect(await seedDemoFiles(real.store, Date.now())).toBe(false);
  expect(await real.store.settings.get(DEMO_FILES_KEY, null)).toBeNull();
});

it("adds one conversation whose attachments are stored with their bytes, once per profile", async () => {
  const backend = await demoBackend(1);
  const now = Date.now();
  expect(await seedDemoFiles(backend.store, now)).toBe(true);
  expect(await seedDemoFiles(backend.store, now + 1000)).toBe(false);

  const account = (await backend.store.accounts.list())[0]!;
  const top = (await backend.store.threads.list({ view: "inbox", accountId: account.id, limit: 1 })).items[0]!;
  expect(top.subject).toBe(DEMO_FILES_SUBJECT);
  expect(top.messageCount).toBe(1);
  const thread = (await backend.store.threads.get(top.id))!;
  const stored = thread.messages[0]!.attachments;
  const files = await demoFiles();
  expect(stored.map((a) => a.filename)).toEqual(files.map((f) => f.filename));
  for (const [i, a] of stored.entries()) {
    expect(a.assetId).toBeTruthy();
    expect(a.size).toBe(files[i]!.bytes.length);
    const chunks: Buffer[] = [];
    for (let n = 0; n < Math.ceil(a.size / ATTACHMENT_CHUNK); n++) chunks.push(Buffer.from((await backend.store.attachments.read(account.id, a.assetId!, n))!, "base64"));
    expect(new Uint8Array(Buffer.concat(chunks))).toEqual(files[i]!.bytes);
  }
});

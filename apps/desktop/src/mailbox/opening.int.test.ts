import { Worker } from "node:worker_threads";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { beforeAll, afterAll, expect, it } from "vitest";
import { Db, MIGRATIONS, nodeSqliteDriver, createAccount, ingestMessages, registerFunctions, SCHEMA_VERSION, BODY_READY_APPLICATION_ID } from "@terno/db";
import { oldMailbox } from "../../../../packages/db/src/test/old-mailbox";
import { msg } from "../../../../packages/store/src/conformance/fixtures";
import { openNodeMailbox, nodeStore } from "@terno/backend";
import type { MainToBackend } from "../ipc";

const text = "😀e\u0301\r\nexact old entry phrase ".repeat(9000), html = `<p>${text}</p>`;
let fixtureDirectory: string;
beforeAll(async () => {
  fixtureDirectory = mkdtempSync(join(tmpdir(), "terno-entry-fixture-"));
  await build({ entryPoints: [fileURLToPath(new URL("./opening.fixture.ts", import.meta.url))], outfile: join(fixtureDirectory, "entry.cjs"), bundle: true, platform: "node", format: "cjs", target: "node24", external: ["node:*"], logLevel: "silent", define: { "import.meta.url": "__fixtureMetaUrl" }, banner: { js: "const __fixtureMetaUrl = require('node:url').pathToFileURL(__filename).href;" } });
  copyFileSync(fileURLToPath(new URL("../../../../packages/backend/dist/incoming.worker.cjs", import.meta.url)), join(fixtureDirectory, "incoming.worker.cjs"));
});
afterAll(() => rmSync(fixtureDirectory, { recursive: true, force: true }));

type Event = { tag: string; outcome?: string; kind?: string; reason?: string; code?: number };
function owner(mode: string) {
  const worker = new Worker(join(fixtureDirectory, "entry.cjs"), { workerData: { mode }, execArgv: [], env: { NODE_OPTIONS: process.env.NODE_OPTIONS ?? "" } });
  const events: Event[] = [], waiting = new Set<{ tag: string; resolve(event: Event): void }>();
  let exited = false;
  const record = (event: Event) => { events.push(event); for (const waiter of waiting) if (waiter.tag === event.tag || event.tag === "exit" || event.tag === "error") { waiting.delete(waiter); waiter.resolve(event); } };
  worker.on("message", (value) => {
    if (value.type === "secret") worker.postMessage({ type: "secret-result", id: value.id, ok: false, error: "No synthetic credential" });
    record({ tag: value.fixture ?? value.type, outcome: value.outcome, kind: value.gate?.kind, reason: value.gate?.reason });
  });
  worker.on("error", () => record({ tag: "error" }));
  worker.on("exit", (code) => { exited = true; record({ tag: "exit", code }); });
  const until = (tag: string): Promise<Event> => { const prior = events.find((event) => event.tag === tag || event.tag === "exit" || event.tag === "error"); return prior ? Promise.resolve(prior) : new Promise((resolve) => waiting.add({ tag, resolve })); };
  return { events, worker, until, async barrier() { const count = events.filter((event) => event.tag === "barrier").length; worker.postMessage({ fixture: "barrier" }); if (count === 0) await until("barrier"); }, async close() { if (!exited) { worker.postMessage({ fixture: "dispose" }); await until("disposed"); await worker.terminate(); } } };
}
function legacy(path: string, fail: boolean) {
  const db = new Db(nodeSqliteDriver, path);
  try {
    registerFunctions(db);
    for (const migration of MIGRATIONS) if (migration.version <= 38) db.tx(() => { db.exec(migration.sql); db.exec(`PRAGMA user_version=${migration.version}`); });
    const account = createAccount(db, { kind: "gmail", email: "synthetic@example.test", displayName: "Synthetic", color: "brown" }, 1);
    db.exec("ALTER TABLE messages ADD COLUMN unsubscribe TEXT; ALTER TABLE messages ADD COLUMN code TEXT; ALTER TABLE threads ADD COLUMN only_yours INTEGER NOT NULL DEFAULT 0; ALTER TABLE threads ADD COLUMN code TEXT");
    ingestMessages(db, [msg({ accountId: account.id, providerMsgId: "legacy", bodyText: text, bodyHtml: html, bodyState: "partial" })], 1);
    db.exec("ALTER TABLE messages DROP COLUMN unsubscribe; ALTER TABLE messages DROP COLUMN code; ALTER TABLE threads DROP COLUMN only_yours; ALTER TABLE threads DROP COLUMN code");
    if (fail) db.exec("CREATE TABLE body_parts(synthetic_collision INTEGER)");
  } finally { db.close(); }
}
function init(directory: string): MainToBackend {
  return { type: "init", dbPath: join(directory, "mail.db"), demo: false, dev: false, devMode: false, proStandIn: false, contacts: false, online: false, focused: false, socketPath: join(directory, "agent.sock"), tokenPath: join(directory, "agent.token"), version: "test", diag: { session: "synthetic-opening-session", build: "test", channel: "test" } };
}
function exactOld(path: string, version: number) {
  const db = new Db(nodeSqliteDriver, path, { readonly: true });
  try { expect(db.get<{ user_version: number }>("PRAGMA user_version")!.user_version).toBe(version); const row = db.get<{ body_text: string; body_html: string }>("SELECT body_text,body_html FROM message_bodies")!; expect(row.body_text === text && row.body_html === html).toBe(true); }
  finally { db.close(); }
}

for (const mode of ["prepared-cancel", "prepared-success", "migration-error"] as const) it(`actual native entry retains opening ownership through ${mode}`, async () => {
  const directory = mkdtempSync(join(tmpdir(), "terno-entry-opening-")), path = join(directory, "mail.db");
  legacy(path, mode === "migration-error");
  const native = owner(mode);
  try {
    expect((await native.until("booted")).tag).toBe("booted"); native.worker.postMessage(init(directory));
    const phase = mode === "migration-error" ? "native-exit" : "prepared";
    expect((await native.until(phase)).tag, "entry must enter the owned asynchronous admission path").toBe(phase);
    // plan 255: no backup before the migration
    expect(existsSync(join(directory, "backups"))).toBe(false);
    expect(native.events.some((event) => event.tag === "host-open" || event.tag === "ready")).toBe(false);
    if (mode === "migration-error") {
      native.worker.postMessage({ fixture: "release-retirement" });
      const failure = await native.until("open-failed"); expect(failure.kind).toBe("failed"); expect(failure.reason).toBe("migration"); exactOld(path, 44);
    } else if (mode === "prepared-success") {
      native.worker.postMessage({ fixture: "release-prepared" }); expect((await native.until("native-exit")).tag).toBe("native-exit");
      await native.barrier(); expect(native.events.some((event) => event.tag === "ready" || event.tag === "host-open")).toBe(false);
      native.worker.postMessage({ fixture: "release-retirement" }); expect((await native.until("ready")).tag).toBe("ready");
      expect(native.events.some((event) => event.tag === "host-open")).toBe(true);
      native.worker.postMessage({ type: "shutdown", id: 1, force: true, deadlineMs: 5000 }); expect((await native.until("shutdown-result")).outcome).toBe("closed");
    } else {
      native.worker.postMessage({ type: "shutdown", id: 1, force: true, deadlineMs: 5000 });
      if (mode === "prepared-cancel") { expect((await native.until("native-exit")).tag).toBe("native-exit"); exactOld(path, SCHEMA_VERSION); }
      await native.barrier(); expect(native.events.some((event) => event.tag === "shutdown-result"), "logical abort must not acknowledge owned physical work").toBe(false);
      native.worker.postMessage({ fixture: "release-retirement" });
      expect((await native.until("shutdown-result")).outcome).toBe("closed");
      expect(native.events.some((event) => event.tag === "ready" || event.tag === "host-open")).toBe(false);
      exactOld(path, SCHEMA_VERSION);
      await native.close();
      const store = nodeStore(await openNodeMailbox(path), { instantSearch: false });
      try { const message = (await store.threads.get(1))!.messages[0]!; expect(message.bodyText === text && message.bodyHtml === html).toBe(true); expect(message.bodyState).toBe("partial"); }
      finally { await store.close(); }
    }
    expect(native.events.some((event) => event.tag === "unexpected-route")).toBe(false);
  } finally { await native.close(); rmSync(directory, { recursive: true, force: true }); }
});

/** a mailbox one schema behind whose bodies are converted, as every recent Terno leaves it: the host's own open migrates it */
function behind(path: string) {
  oldMailbox(path, SCHEMA_VERSION - 1, 2);
  const db = new Db(nodeSqliteDriver, path);
  try { db.exec(`PRAGMA application_id = ${BODY_READY_APPLICATION_ID}`); } finally { db.close(); }
}

// plan 255: an update migrates in the host's own open with no backup, and an earlier build's backups go
it("actual native entry: an ordinary update, no backup, an old backups folder removed", async () => {
  const directory = mkdtempSync(join(tmpdir(), "terno-entry-update-")), path = join(directory, "mail.db"), backups = join(directory, "backups");
  behind(path);
  mkdirSync(join(backups, "1000-v1-v2"), { recursive: true });
  writeFileSync(join(backups, "1000-v1-v2", "terno.db"), Buffer.alloc(4096));
  const native = owner("ordinary");
  try {
    expect((await native.until("booted")).tag).toBe("booted"); native.worker.postMessage(init(directory));
    expect((await native.until("ready")).tag).toBe("ready");
    // the gate said migrating, then open; no legacy owner, nothing else in between
    expect(native.events.filter((event) => event.tag === "gate").map((event) => event.kind)).toEqual(["upgrading", "open"]);
    expect(native.events.some((event) => event.tag === "legacy-start")).toBe(false);
    for (let i = 0; i < 100 && existsSync(backups); i++) await new Promise((r) => setTimeout(r, 20));
    expect(existsSync(backups)).toBe(false);
    native.worker.postMessage({ type: "shutdown", id: 1, force: true, deadlineMs: 5000 }); expect((await native.until("shutdown-result")).outcome).toBe("closed");
    const db = new Db(nodeSqliteDriver, path, { readonly: true });
    try {
      expect(db.get<{ user_version: number }>("PRAGMA user_version")!.user_version).toBe(SCHEMA_VERSION);
      expect(db.all<{ subject: string }>("SELECT subject FROM drafts ORDER BY id").map((r) => r.subject)).toEqual(["draft 1", "draft 2"]);
    } finally { db.close(); }
    expect(native.events.some((event) => event.tag === "unexpected-route")).toBe(false);
  } finally { await native.close(); rmSync(directory, { recursive: true, force: true }); }
});

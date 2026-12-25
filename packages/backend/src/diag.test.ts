/**
 * The backend's failures as diagnostics: a user error (a sign-in to redo,
 * offline) is a warning with its code and never a record; a bug is one
 * record with its code, captured once, and the renderer learns which it was.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { breadcrumb, breadcrumbs, buildReport, installDiag, type DiagEntry, type ErrorRecord } from "@terno/core/diag";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb } from "@terno/db";
import { ProviderAuthError, ProviderError, type MailProvider, type ProviderRegistry, type SyncSink } from "@terno/mail";
import type { IncomingMessage } from "@terno/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { QUICK_CHECK_EVERY_MS } from "./quick-checks";

const cleanups: (() => Promise<void> | void)[] = [];
let entries: DiagEntry[] = [];
let records: ErrorRecord[] = [];
beforeEach(() => {
  entries = [];
  records = [];
  installDiag({ proc: "backend", version: "t", build: "t", channel: "test", sink: { write: (e) => entries.push(e), capture: (r) => records.push(r) } });
});
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup(syncError: () => Error | null, onSync?: (sink: SyncSink) => Promise<void> | void, autoSync = false) {
  const dir = mkdtempSync(join(tmpdir(), "terno-diag-"));
  const registry: ProviderRegistry = {
    create: () =>
      ({
        async verify() {},
        async sync(sink: SyncSink) {
          const e = syncError();
          if (e) throw e;
          await onSync?.(sink);
        },
        async execute() {
          throw new TypeError("Cannot read properties of undefined (reading 'uid')");
        },
        async close() {},
      }) as unknown as MailProvider,
    async verifyImap() {},
    async connectGmail() {
      throw new Error("not in tests");
    },
  } as unknown as ProviderRegistry;
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "t", cipher: plaintextCipher, providers: registry, autoSync });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "renderer", origin: "renderer" });
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  const accountId = createAccount(sqlDb(backend.store), { kind: "imap", email: "luis@empresa.mx", displayName: "Luis", color: "brown", providerConfig: {} }).id;
  return { backend, client: new RpcClient(c), accountId };
}

const mail = (accountId: number, id: string): IncomingMessage => ({
  accountId, providerMsgId: id, providerThreadId: null, rfcMessageId: `<${id}@example.com>`, inReplyTo: null, references: [],
  from: { name: "Ana", email: "ana@example.com" }, to: [{ name: "Luis", email: "luis@empresa.mx" }], cc: [], bcc: [],
  subject: id, date: 1_700_000_000_000, snippet: "", bodyText: "", bodyHtml: null, bodyState: "full", listId: null,
  isRead: true, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 1,
});

describe("backend diagnostics", () => {
  it("a sign-in to redo or being offline is a warning, never a record", async () => {
    let next: Error | null = new ProviderAuthError("Invalid credentials for luis@empresa.mx");
    const { backend, accountId } = await setup(() => next);
    await backend.syncAccount(accountId);
    // the refusal holds every sync until the account is signed in again (account-status owner)
    await backend.signedIn(accountId);
    next = new ProviderError("ETIMEDOUT imap.empresa.mx", true);
    await backend.syncAccount(accountId);
    expect(records).toEqual([]);
    const warnings = entries.filter((e) => e.code === "sync.failed");
    expect(warnings.map((e) => [e.level, e.fields])).toEqual([
      ["warn", { accountKind: "imap", errorClass: "ProviderAuthError", retryable: false }],
      ["warn", { accountKind: "imap", errorClass: "ProviderError", retryable: true }],
    ]);
    // the address in the message is scrubbed; no frame comes from the message line
    expect(JSON.stringify(entries)).not.toContain("luis@");
    expect(entries[0]!.err!.frames.every((f) => f.file !== "empresa.mx")).toBe(true);
  });

  it.each([true, false])("provider HTTP evidence and multiline messages stay out of diagnostics (retryable=%s)", async (retryable) => {
    const markers = ["S51BackendSecret", "s51-backend@example.invalid", "S51BackendSubject", "S51BackendBody", "S51BackendRetryHeader", "S51BackendCause"];
    const url = `https://provider.invalid/messages?access_token=${markers[0]}`;
    const error = Object.assign(new ProviderError(`${markers[3]} ${url}\n    at ${markers[2]} (${markers[1]}:1:2)`, retryable, false, false, {
      source: "http-response",
      request: { endpoint: "gmail-api", purpose: "mail" },
      status: 429,
      quotaScope: "unknown",
      received: { source: "date-now", kind: "wall", wallMs: Date.now() },
      retryAfter: { kind: "value", value: markers[4]! },
      serverDate: { kind: "value", value: markers[1]! },
    }), { status: 429, cause: new Error(markers[5]) });
    expect(error.httpResponse!.retryAfter).toEqual({ kind: "value", value: markers[4] });
    expect(Object.keys(error)).not.toContain("httpResponse");
    const { backend, accountId } = await setup(() => error);
    await backend.syncAccount(accountId);
    const failures = entries.filter((e) => e.code === "sync.failed");
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ level: retryable ? "warn" : "error", fields: { errorClass: "ProviderError", retryable }, err: { name: "ProviderError", status: 429 } });
    expect(records).toHaveLength(retryable ? 0 : 1);
    const output = JSON.stringify({ entries, records, reports: records.map((r) => buildReport(r, { installId: "synthetic-install" })) });
    for (const marker of markers) expect(output).not.toContain(marker);
    // Recovery still has the provider's local message; diagnostic filtering must not mutate it.
    expect(error.message).toContain(markers[3]);
  });

  it("a bug in sync is one record with its code; the successful sync left a crumb", async () => {
    let next: Error | null = null;
    const { backend, accountId } = await setup(() => next);
    await backend.syncAccount(accountId);
    next = new TypeError("undefined is not iterable");
    await backend.syncAccount(accountId);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ code: "sync.failed", kind: "error", proc: "backend", fields: { accountKind: "imap", errorClass: "TypeError", retryable: false } });
    expect(records[0]!.crumbs.map((c) => c.code)).toContain("sync.done");
  });

  it("100 idle passes keep the trail and mirror nothing (plan 548)", async () => {
    const ran = { quick: 0, ordinary: 0 };
    const { backend, accountId } = await setup(() => null, (sink) => void ran[sink.quick ? "quick" : "ordinary"]++);
    // quick checks admitted as a focused window's would be
    (backend as unknown as { quickAdmitted(id: number): boolean }).quickAdmitted = () => true;
    // passes a poll apart, so a crumb of each would be a mirror of its own (a write of rings.json on the desktop)
    const start = 1_700_000_000_000;
    let now = start;
    const mirror = vi.fn();
    installDiag({ proc: "backend", version: "t", build: "t", channel: "test", now: () => now, sink: { write: () => {}, capture: () => {}, mirror } });
    for (let i = 0; i < 20; i++) breadcrumb("sync", "net.changed", { netReason: "wake", online: i % 2 === 0 });
    await backend.syncAccount(accountId);
    now += 40_000;
    breadcrumb("sync", "net.changed", { netReason: "wake", online: true });
    mirror.mockClear();
    for (let i = 0; i < 100; i++) {
      now += 40_000;
      await backend.syncAccount(accountId, undefined, { quick: i % 2 === 1 });
    }
    const codes = breadcrumbs().filter((c) => c.ts >= start && c.ts <= now).map((c) => c.code);
    expect({ earlier: codes.filter((c) => c === "net.changed").length, done: codes.filter((c) => c === "sync.done").length, mirrors: mirror.mock.calls.length }).toEqual({ earlier: 21, done: 1, mirrors: 0 });
    expect(ran).toEqual({ quick: 50, ordinary: 51 });
  });

  it("a pass after a failure, one with new mail and a slow one each leave a crumb (plan 548)", async () => {
    let next: Error | null = null;
    let during: ((sink: SyncSink) => Promise<void> | void) | undefined;
    const { backend, accountId } = await setup(() => next, (sink) => during?.(sink));
    const done = () => breadcrumbs().filter((c) => c.code === "sync.done").length;
    installDiag({ proc: "backend", version: "t", build: "t", channel: "test" });
    const base = done();
    const pass = async (outcome = "ok") => {
      await backend.syncAccount(accountId);
      expect(backend.syncTrace.last(accountId)).toBe(outcome);
      return done() - base;
    };
    expect(await pass()).toBe(1); // the first
    expect(await pass()).toBe(1);
    next = new ProviderError("ETIMEDOUT", true);
    expect(await pass("retry")).toBe(1);
    next = null;
    expect(await pass()).toBe(2);
    expect(await pass()).toBe(2);
    during = (sink) => sink.ingest([mail(accountId, "live")], { live: true });
    expect(await pass()).toBe(3);
    // old mail (a backfill's) isn't news
    during = (sink) => sink.ingest([mail(accountId, "old")], { live: false });
    expect(await pass()).toBe(3);
    const real = performance.now.bind(performance);
    let ahead = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => real() + ahead);
    cleanups.push(() => clock.mockRestore());
    during = () => { ahead += QUICK_CHECK_EVERY_MS; };
    expect(await pass()).toBe(4);
    during = undefined;
    expect(await pass()).toBe(4);
  });

  it("back from offline leaves a crumb though no pass failed (plan 548, Codex code review 2)", async () => {
    // a backend that follows the network (never started: no poll of its own)
    const { backend, accountId } = await setup(() => null, undefined, true);
    const base = breadcrumbs().filter((c) => c.code === "sync.done").length;
    const pass = async () => {
      await backend.syncAccount(accountId);
      return breadcrumbs().filter((c) => c.code === "sync.done").length - base;
    };
    expect([await pass(), await pass()]).toEqual([1, 1]);
    backend.networkChanged(false, "offline");
    await expect.poll(async () => (await backend.store.accounts.get(accountId))!.syncState.connection?.state).toBe("offline");
    expect(backend.syncTrace.last(accountId)).toBe("ok");
    // the probe that gets through
    expect(await pass()).toBe(2);
    expect(await pass()).toBe(2);
  });

  it("an RPC handler that throws is captured once, under its method; the renderer learns it was a bug", async () => {
    const { backend, client } = await setup(() => null);
    (backend.store.threads as { get: unknown }).get = () => {
      throw new RangeError("boom");
    };
    await expect(client.call("threads.get", { threadId: 1 })).rejects.toMatchObject({ code: "INTERNAL", expected: false });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ code: "rpc.handler_threw", fields: { method: "threads.get", rpcCode: "INTERNAL", errorClass: "RangeError" } });
  });
});

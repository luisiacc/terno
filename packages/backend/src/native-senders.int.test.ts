import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nativeRef } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb } from "@terno/db";
import { demoRegistry, ProviderAuthError, ProviderError, type ProviderRegistry, type SendPayload } from "@terno/mail";
import { afterEach, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { deferred } from "./test/imap-idle-fixture";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const stop of cleanup.splice(0)) await stop(); });

const input = { email: "desk@brand.test", name: "Team", host: "smtp.example.test", port: 465, secure: true, user: "team", password: "synthetic-password" };
async function setup(send?: ProviderRegistry["smtp"], test?: ProviderRegistry["smtp"]) {
  const dir = mkdtempSync(join(tmpdir(), "terno-native-smtp-"));
  const tests: SendPayload[] = [];
  const submitted: SendPayload[] = [];
  let now = Date.now();
  const backend = new Backend({
    dbPath: join(dir, "test.db"), version: "test", autoSync: false, cipher: plaintextCipher, now: () => now,
    providers: {
      ...demoRegistry,
      smtp: async (config, payload, hooks) => {
        if (hooks) {
          submitted.push(payload);
          if (send) return send(config, payload, hooks);
        } else {
          tests.push(payload);
          if (test) return test(config, payload);
        }
        return { raw: new Uint8Array(), rejected: [] };
      },
    },
  });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "renderer", origin: "renderer" });
  const client = new RpcClient(c);
  cleanup.push(async () => { client.close(); await backend.stop(); rmSync(dir, { recursive: true, force: true }); });
  await backend.store.ready;
  const id = createAccount(sqlDb(backend.store), { kind: "gmail", email: "owner@example.test", displayName: "Owner", color: "brown" }).id;
  const start = async () => {
    const { challenge } = await client.call("accounts.testSender", { ...input, id, requestId: crypto.randomUUID() });
    return { id, challenge, code: /code is ([A-F0-9]{8})/.exec(tests.at(-1)!.text)![1]! };
  };
  const confirm = async () => {
    await client.call("accounts.confirmSender", await start());
    return (await backend.store.accounts.get(id))!.nativeSenders![0]!;
  };
  return { backend, client, id, tests, submitted, start, confirm, advance() { now += 601_000; } };
}

it("only a one-use code in the requesting window commits a local sender, and exports carry no authority", async () => {
  const { start, tests, client, id, backend } = await setup();
  const p = await start();
  expect(tests[0]).toMatchObject({ from: { email: input.email }, to: [{ email: input.email }], cc: [], bcc: [] });
  expect((await backend.store.accounts.get(id))!.nativeSenders).toBeUndefined();
  await expect(backend.server.invoke("accounts.confirmSender", p, { clientId: "other", origin: "renderer" })).rejects.toThrow();
  await expect(client.call("accounts.confirmSender", { ...p, code: "incorrect" })).rejects.toThrow();
  const attempts = await Promise.allSettled([client.call("accounts.confirmSender", p), client.call("accounts.confirmSender", p)]);
  expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
  const sender = (await backend.store.accounts.get(id))!.nativeSenders![0]!;
  const sendAs = nativeRef(sender);
  await client.call("accounts.update", { id, defaultSender: sendAs });
  await backend.store.drafts.save({ accountId: id, sendAs, subject: "Keep", bodyText: "Body", to: [], cc: [] }, 1);
  const file = await client.call("app.export", {});
  expect(file).toMatchObject({ version: 3, drafts: [{ sendAs: "smtp:missing:" + input.email }] });
  await client.call("app.import", { data: file });
  expect(await backend.store.drafts.list()).toHaveLength(1);
  for (const secret of [sender.id, input.password, p.code, input.host]) expect(JSON.stringify(file)).not.toContain(secret);
  await client.call("accounts.removeSender", { id, senderId: sender.id });
  expect((await backend.store.accounts.get(id))!.nativeSenders).toBeUndefined();
  expect((await backend.store.secrets.names()).some((s) => s.includes(":smtp_"))).toBe(false);
});

it("expires, cancels and limits guesses without storing an unconfirmed sender", async () => {
  const { start, client, advance, backend, id } = await setup();
  const one = await start();
  await client.call("accounts.cancelSender", { id, challenge: one.challenge });
  await expect(client.call("accounts.confirmSender", one)).rejects.toThrow();
  const two = await start();
  for (let i = 0; i < 5; i++) await expect(client.call("accounts.confirmSender", { ...two, code: "wrong" })).rejects.toThrow();
  await expect(client.call("accounts.confirmSender", two)).rejects.toThrow();
  const three = await start();
  await expect(start()).rejects.toThrow();
  advance();
  await expect(client.call("accounts.confirmSender", three)).rejects.toThrow();
  expect((await backend.store.accounts.get(id))!.nativeSenders).toBeUndefined();
});

it.each(["revoked", "refused"])("returns a %s send to Drafts once and leaves Gmail usable", async (reason) => {
  const { backend, client, confirm, id, submitted } = await setup(async () => { throw new ProviderAuthError(input.password); });
  const sender = await confirm();
  const sendAs = nativeRef(sender);
  const store = backend.store;
  const p = { accountId: id, sendAs, subject: "Test", bodyText: "Keep me", to: [{ name: "", email: "elsewhere@brand.test" }], cc: [], bcc: [] };
  const draft = (await store.drafts.save(p, 1))!;
  const { opId } = await store.compose.queueSend({ ...p, recordReply: true, now: 2, draftId: draft.id, draftRevision: draft.revision, draftGeneration: draft.generation });
  if (reason === "revoked") {
    await client.call("accounts.removeSender", { id, senderId: sender.id });
    await confirm();
    await store.accounts.update(id, { sendAs: [{ name: sender.name, email: sender.email, isDefault: true }] });
  }
  await backend.runWorker();
  await backend.runWorker();
  expect(submitted).toHaveLength(reason === "revoked" ? 0 : 1);
  const op = (await store.ops.get(opId))!;
  expect(op.state).toBe("failed");
  expect(op.last_error).not.toContain(input.password);
  expect(await store.drafts.list()).toMatchObject([{ send_as: sendAs, body_text: "Keep me" }]);
  const primary = await store.compose.queueSend({ ...p, sendAs: undefined, recordReply: false, now: 3 });
  await backend.runWorker();
  expect((await store.ops.get(primary.opId))?.state).toBe("succeeded");
});

it("cancels the pending test connection on window disconnect", async () => {
  const { promise, resolve } = deferred<() => boolean>();
  const hold = deferred<void>();
  const { backend, id } = await setup(undefined, async (config) => {
    resolve(config.senderLive!);
    await hold.promise;
    return { raw: new Uint8Array(), rejected: [] };
  });
  const [c, s] = createMemoryTransportPair();
  const close = backend.connect(s, { clientId: "test-window", origin: "renderer" });
  const caller = new RpcClient(c);
  const running = caller.call("accounts.testSender", { ...input, id, requestId: crypto.randomUUID() }).catch(() => {});
  const live = await promise;
  try {
    expect(live()).toBe(true);
    close();
    expect(live()).toBe(false);
  } finally { hold.resolve(); caller.close(); await running; }
});

async function queued(send: NonNullable<ProviderRegistry["smtp"]>, recipients = ["elsewhere@brand.test"]) {
  const t = await setup(send);
  const sendAs = nativeRef(await t.confirm());
  const message = { accountId: t.id, sendAs, subject: "Test", bodyText: "Keep me", to: recipients.map((email) => ({ name: "", email })), cc: [], bcc: [] };
  const store = t.backend.store;
  const draft = (await store.drafts.save(message, 1))!;
  const { opId } = await store.compose.queueSend({ ...message, recordReply: true, now: 2, draftId: draft.id, draftRevision: draft.revision, draftGeneration: draft.generation });
  return { ...t, store, opId, sendAs };
}

it("a shutdown pause during SMTP login releases the unsent attempt", async () => {
  const entered = deferred<void>();
  const hold = deferred<void>();
  const { backend, store, opId } = await queued(async (config) => {
    entered.resolve();
    await hold.promise;
    if (!config.senderLive!()) throw new ProviderAuthError("session closed");
    return { raw: new Uint8Array(), rejected: [] };
  });
  const running = backend.runWorker();
  await entered.promise;
  try {
    expect(await backend.quiesce(0)).toBe("sending");
  } finally { hold.resolve(); }
  await running;
  expect(await store.ops.get(opId)).toMatchObject({ state: "queued", attempts: 0 });
  backend.resume();
  await backend.runWorker();
  expect((await store.ops.get(opId))?.state).toBe("succeeded");
});

it("an exhausted temporary SMTP refusal returns the original editable draft", async () => {
  const { backend, store, opId, advance, sendAs } = await queued(async () => { throw ProviderError.deferred("450 temporary"); });
  for (let attempt = 0; attempt < 8; attempt++) {
    await backend.runWorker();
    advance();
  }
  expect((await store.ops.get(opId))?.state).toBe("failed");
  expect(await store.drafts.list()).toMatchObject([{ send_as: sendAs, body_text: "Keep me" }]);
});

it.each(["markSent", "discard"] as const)("an uncertain SMTP send stays actionable after removal until %s", async (resolution) => {
  const { backend, store, opId, client, id, submitted } = await queued(async () => { throw new ProviderError("lost reply", false, true); });
  await backend.runWorker();
  const sender = (await store.accounts.get(id))!.nativeSenders![0]!;
  await client.call("accounts.removeSender", { id, senderId: sender.id });
  await expect(client.call("ops.resolveUnknown", { opId, resolution: "retry" })).rejects.toThrow();
  const receipts = () => client.call("ops.recipientReceipts", { accountId: id });
  expect(await receipts()).toMatchObject([{ opId, nativeSmtp: true, outcomeUncertain: true }]);
  await client.call("ops.resolveUnknown", { opId, resolution });
  expect((await receipts()).some((r) => r.outcomeUncertain)).toBe(false);
  expect((await store.ops.get(opId))?.state).toBe(resolution === "markSent" ? "succeeded" : "failed");
  expect(submitted).toHaveLength(1);
});

it("keeps the original server and bytes through two rounds of rejected recipients", async () => {
  const recipients = ["one@example.test", "two@example.test", "three@example.test"];
  const wire = new TextEncoder().encode("Subject: Test\r\n\r\nKeep me\r\n");
  const attempts: { host: string; raw: Uint8Array; to: string[] }[] = [];
  const { backend, store, opId, sendAs } = await queued(async (config, payload, hooks) => {
    const raw = hooks?.recovery?.raw ?? await hooks!.prepare!(wire);
    const to = hooks?.recovery?.envelope.to ?? payload.to.map((r) => r.email);
    await hooks!.beforeSubmission!();
    attempts.push({ host: config.host, raw, to });
    hooks!.accepted!();
    return { raw, rejected: to.slice(1), outcomes: to.map((email, i) => ({ email, outcome: i ? "rejected" : "accepted" })) };
  }, recipients);
  await backend.runWorker();
  const child = await backend.recoverRejectedRecipients(opId);
  await backend.runWorker();
  const last = await backend.recoverRejectedRecipients(child);
  await backend.runWorker();
  for (const id of [opId, child, last]) {
    const op = (await store.ops.get(id))!;
    expect(op.state).toBe("succeeded");
    expect(JSON.parse(op.target_json)).toMatchObject({ smtpSender: sendAs, submissionAccepted: true });
  }
  expect(attempts).toEqual(recipients.map((_, i) => ({ host: input.host, raw: wire, to: recipients.slice(i) })));
});

it("never releases a send that was accepted before a recording failure", async () => {
  const { backend, submitted, store, opId } = await queued(async (_config, _payload, hooks) => {
    hooks!.accepted!();
    throw new Error("post-acceptance failure");
  });
  await backend.runWorker();
  await backend.runWorker();
  expect(await store.ops.sendSubmission(opId)).toMatchObject({ accepted: true, state: "unknown" });
  await expect(store.ops.resolveUnknown(opId, "retry", 4)).rejects.toThrow();
  expect(await store.drafts.list()).toEqual([]);
  expect(submitted).toHaveLength(1);
});

it("reports a test login refusal without the server transcript or password", async () => {
  const { start } = await setup(undefined, async () => { throw new ProviderAuthError(input.password); });
  await expect(start()).rejects.toMatchObject({ message: "The outgoing server rejected the login. Check the username and app password." });
});

it("removing the mailbox drops both its saved SMTP login and a pending test", async () => {
  const { client, backend, id, confirm, tests } = await setup();
  await confirm();
  const { challenge } = await client.call("accounts.testSender", { ...input, id, requestId: crypto.randomUUID(), email: "other@brand.test" });
  const code = /code is ([A-F0-9]{8})/.exec(tests.at(-1)!.text)![1]!;
  expect((await backend.store.secrets.names()).some((s) => s.includes(":smtp_"))).toBe(true);
  await client.call("accounts.remove", { id });
  await expect(client.call("accounts.confirmSender", { id, challenge, code })).rejects.toThrow();
  expect((await backend.store.secrets.names()).some((s) => s.includes(":smtp_"))).toBe(false);
});

it("revokes an in-flight sender before the body even if the same address is added again", async () => {
  const started = deferred<() => boolean>(), hold = deferred<void>();
  const { backend, client, id, store, opId, confirm } = await queued(async (config) => {
    started.resolve(config.senderLive!);
    await hold.promise;
    if (!config.senderLive!()) throw new ProviderAuthError("revoked");
    return { raw: new Uint8Array(), rejected: [] };
  });
  const running = backend.runWorker();
  const live = await started.promise;
  try {
    const original = (await store.accounts.get(id))!.nativeSenders![0]!;
    await client.call("accounts.removeSender", { id, senderId: original.id });
    expect((await confirm()).id).not.toBe(original.id);
    expect(live()).toBe(false);
  } finally { hold.resolve(); }
  await running;
  expect((await store.ops.get(opId))?.state).toBe("failed");
  expect(await store.drafts.list()).toMatchObject([{ body_text: "Keep me" }]);
});

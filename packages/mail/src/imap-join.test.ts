// Plan 320 §4.7 item 6: IMAP's hidden join messages against an in-memory IMAP server: APPENDed to Trash, read-marked;
// the UID from APPENDUID or the plain-id search; UIDVALIDITY checked before a read or a delete; UID EXPUNGE only with
// UIDPLUS; no Trash, no message.
import { readJoinMessage } from "@terno/core";
// the backend's test server (it isn't a dependency of this package; mail's tests already borrow backend helpers)
import imapkit from "../../backend/node_modules/imapkit";
import { afterEach, expect, it } from "vitest";
import { createImapProvider } from "./imap";
import { nodeImapRuntime } from "./imap-runtime-node";
import { joinRaw } from "./test/join.fixture";
import type { ProviderContext } from "./types";

const ME = "testuser@example.test";
const signal = new AbortController().signal;
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });

async function setup(o: { uidplus?: boolean; trash?: boolean; plainTrash?: boolean } = {}) {
  const server = imapkit({
    plugins: ["SPECIAL-USE", "ENABLE", ...(o.uidplus === false ? [] : ["UIDPLUS"])],
    storage: { INBOX: {}, "": { separator: "/", folders: { ...(o.trash === false ? {} : { Bin: { "special-use": "\\Trash" } }), ...(o.plainTrash ? { Trash: {} } : {}), Projects: {} } } },
  });
  const commands: string[] = [];
  server.script.add({ on: "command", run: true, when(ctx) { commands.push(`${ctx.command} ${ctx.data}`); return false; } });
  const port = await server.start(0, "127.0.0.1");
  const ctx = {
    account: { id: 1, kind: "imap", email: ME },
    config: { imap: { host: "127.0.0.1", port, secure: false, user: "testuser" }, smtp: { host: "127.0.0.1", port: 1, secure: false, user: "testuser" }, senderName: "", appendToSent: false },
    getSecret: async () => "testpass",
    loadCursor: async () => null,
    saveCursor: async () => {},
    store: { locations: {} },
  } as unknown as ProviderContext;
  const provider = createImapProvider(ctx, { allowInsecure: true, runtime: nodeImapRuntime });
  cleanups.push(async () => { await provider.close(); await server.stop(); });
  return { server, commands, join: provider.joinMailbox! };
}

it("APPENDs to Trash, read-marked, with APPENDUID's place; reads it back and expunges it by UID", async () => {
  const t = await setup();
  const ptr = await t.join.write(joinRaw(ME), async () => {}, signal);
  const [message] = t.server.control.listMessages("Bin");
  expect(ptr).toEqual({ kind: "imap", id: `Bin\n${t.server.control.getMailbox("Bin").uidvalidity}\n${message!.uid}` });
  expect(message!.flags).toContain("\\Seen");
  expect(t.server.control.listMessages("INBOX")).toEqual([]);
  // no search: APPENDUID said where
  expect(t.commands.some((c) => c.startsWith("UID SEARCH"))).toBe(false);
  expect(readJoinMessage((await t.join.read(ptr!, signal))!, ME)).not.toBeNull();
  await t.join.remove(ptr!, signal);
  expect(t.server.control.listMessages("Bin")).toEqual([]);
  expect(t.commands.some((c) => c.startsWith("UID EXPUNGE "))).toBe(true);
  expect(t.commands.some((c) => c.startsWith("EXPUNGE"))).toBe(false);
  // gone already: fine
  await t.join.remove(ptr!, signal);
  expect(await t.join.read(ptr!, signal)).toBeNull();
});

it("without UIDPLUS, finds the UID by the header's plain id, and only flags it: a plain EXPUNGE would purge the person's deleted mail", async () => {
  const t = await setup({ uidplus: false });
  const theirs = t.server.control.addMessage("Bin", { raw: Buffer.from("From: a@example.test\r\nSubject: deleted\r\n\r\nx"), flags: ["\\Deleted"] });
  t.server.control.addMessage("Bin", { raw: Buffer.from(joinRaw(ME, { n: 9 })) });
  const ptr = await t.join.write(joinRaw(ME, { n: 3 }), async () => {}, signal);
  expect(t.commands.some((c) => c.startsWith("UID SEARCH") && c.includes("X-TERNO-JOIN"))).toBe(true);
  const ours = t.server.control.listMessages("Bin").at(-1)!;
  expect(ptr!.id.endsWith(`\n${ours.uid}`)).toBe(true);
  await t.join.remove(ptr!, signal);
  expect(t.commands.some((c) => /EXPUNGE/.test(c))).toBe(false);
  expect(t.server.control.getMessage("Bin", ours.uid).flags).toContain("\\Deleted");
  expect(t.server.control.getMessage("Bin", theirs.uid)).toBeTruthy();
});

it("another UIDVALIDITY: read finds nothing and remove does nothing", async () => {
  const t = await setup();
  const ptr = (await t.join.write(joinRaw(ME), async () => {}, signal))!;
  t.server.control.resetUidValidity("Bin", { uids: "keep" });
  t.commands.length = 0;
  expect(await t.join.read(ptr, signal)).toBeNull();
  await t.join.remove(ptr, signal);
  expect(t.server.control.listMessages("Bin")).toHaveLength(1);
  expect(t.commands.some((c) => /STORE|EXPUNGE/.test(c))).toBe(false);
});

it("no Trash: no place to hide one (never the Inbox); a pointer outside Trash or at someone's mail is never touched", async () => {
  const none = await setup({ trash: false });
  expect(await none.join.write(joinRaw(ME), async () => { throw new Error("never kept"); }, signal)).toBeNull();
  expect(none.server.control.listMessages("INBOX")).toEqual([]);
  expect(none.commands.some((c) => c.startsWith("APPEND"))).toBe(false);

  const t = await setup();
  const inbox = t.server.control.addMessage("INBOX", { raw: Buffer.from(joinRaw(ME)) });
  const at = { kind: "imap" as const, id: `INBOX\n${inbox.uidvalidity}\n${inbox.uid}` };
  expect(await t.join.read(at, signal)).toBeNull();
  await t.join.remove(at, signal);
  const copied = t.server.control.addMessage("Bin", { raw: Buffer.from(joinRaw(ME, { from: "stranger@example.test" })) });
  await t.join.remove({ kind: "imap", id: `Bin\n${copied.uidvalidity}\n${copied.uid}` }, signal);
  expect(t.server.control.listMessages("INBOX")).toHaveLength(1);
  expect(t.server.control.listMessages("Bin")).toHaveLength(1);
});

it("A11: a folder named Trash the server doesn't flag \\Trash is no place for one: nothing is APPENDed, and the join uses a code", async () => {
  const t = await setup({ trash: false, plainTrash: true });
  expect(await t.join.write(joinRaw(ME), async () => { throw new Error("never kept"); }, signal)).toBeNull();
  expect(t.commands.some((c) => c.startsWith("APPEND"))).toBe(false);
  expect(t.server.control.listMessages("Trash")).toEqual([]);
});

it("a sweep removes join messages in Trash older than `before`, and leaves newer ones and others' mail", async () => {
  const t = await setup();
  const old = new Date(Date.UTC(2026, 10, 1));
  t.server.control.addMessage("Bin", { raw: Buffer.from(joinRaw(ME, { n: 1 })), internaldate: old });
  t.server.control.addMessage("Bin", { raw: Buffer.from(joinRaw(ME, { n: 2, from: "stranger@example.test" })), internaldate: old });
  t.server.control.addMessage("Bin", { raw: Buffer.from(joinRaw(ME, { n: 3 })), internaldate: new Date(Date.UTC(2026, 11, 8)) });
  await t.join.sweep(Date.UTC(2026, 11, 1), signal);
  const left = t.server.control.listMessages("Bin", { raw: true }).map((m) => readJoinMessage(new Uint8Array(m.raw!), ME)?.joinId[0] ?? "stranger");
  expect(left.sort()).toEqual([3, "stranger"].sort());
});

it("plan 387: a join's APPEND takes its bytes from the runtime, with no global Buffer (the phone has none)", async () => {
  const { createImapJoinMailbox } = await import("./imap-join");
  const raw = joinRaw(ME);
  const view = new Uint8Array(raw);
  const appended: unknown[] = [];
  const session = { append: async (_mailbox: string, bytes: unknown) => (appended.push(bytes), { uid: 7, uidValidity: 9n }) };
  const join = createImapJoinMailbox({
    email: ME,
    bytes: (bytes) => (expect(bytes).toBe(raw), view as never),
    withConnection: (fn) => fn(session as never, () => {}),
    trash: async () => "Bin",
    uidplus: () => true,
  });
  const global = globalThis as { Buffer?: unknown };
  const saved = global.Buffer;
  delete global.Buffer;
  try {
    expect(await join.write(raw, async () => {}, signal)).toEqual({ kind: "imap", id: "Bin\n9\n7" });
  } finally {
    global.Buffer = saved;
  }
  expect(appended).toEqual([view]);
  expect(appended[0]).toBe(view);
});

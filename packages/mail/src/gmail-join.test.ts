// Plan 320 §4.7 item 6: Gmail's hidden join messages against a synthetic Gmail: inserted with no labels, kept, trashed;
// a quit between them finished by `hide`; read only from Trash; never deleted (no full-mail scope); leftovers trashed.
import { readJoinMessage } from "@terno/core";
import { expect, it } from "vitest";
import { createGmailApiProvider, fromBase64url, toBase64url } from "./gmail-api";
import { joinRaw } from "./test/join.fixture";
import type { JoinMailbox, JoinPointer, ProviderContext } from "./types";

const ME = "me@example.test";
const API = "https://gmail.test/mail";

function gmail() {
  const messages = new Map<string, { raw: Uint8Array; labels: Set<string> }>();
  const calls: string[] = [];
  const inserts: { query: string; labelIds: unknown }[] = [];
  let seq = 0;
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const path = url.pathname.slice(new URL(API).pathname.length);
    const method = init?.method ?? "GET";
    calls.push(`${method} ${path}${url.search}`);
    if (method === "POST" && path === "/messages") {
      const body = JSON.parse(String(init?.body)) as { raw: string; labelIds?: unknown };
      inserts.push({ query: url.search, labelIds: body.labelIds });
      const id = `ins${++seq}`;
      messages.set(id, { raw: fromBase64url(body.raw), labels: new Set(body.labelIds as string[]) });
      return Response.json({ id, threadId: id, labelIds: body.labelIds });
    }
    if (method === "GET" && path === "/messages") {
      // the search box: untrashed, from and to the account (Spam and Trash left out by default)
      const found = [...messages].filter(([, m]) => !m.labels.has("TRASH")).map(([id]) => ({ id, threadId: id }));
      return Response.json(found.length ? { messages: found } : { resultSizeEstimate: 0 });
    }
    const [, , id, action] = path.split("/") as [string, string, string, string | undefined];
    const m = messages.get(id);
    if (!m) return Response.json({ error: { code: 404, message: "Requested entity was not found." } }, { status: 404 });
    if (method === "POST" && action === "trash") {
      m.labels.delete("INBOX");
      m.labels.add("TRASH");
      return Response.json({ id, labelIds: [...m.labels] });
    }
    if (url.searchParams.get("format") === "minimal") return Response.json({ id, threadId: id, labelIds: [...m.labels] });
    if (url.searchParams.get("format") === "raw") return Response.json({ id, raw: toBase64url(m.raw) });
    return new Response(null, { status: 400 });
  };
  const ctx = { account: { id: 1, kind: "gmail", email: ME }, config: {}, fetch, store: {} } as unknown as ProviderContext;
  const provider = createGmailApiProvider(ctx, { tokens: { get: async () => "synthetic", invalidate() {} }, buildRaw: async () => new Uint8Array(), endpoints: { api: API } });
  return { messages, calls, inserts, join: provider.joinMailbox!, plant: (raw: Uint8Array, labels: string[]) => { const id = `own${++seq}`; messages.set(id, { raw, labels: new Set(labels) }); return id; } };
}

const signal = new AbortController().signal;
const write = (join: JoinMailbox, raw: Uint8Array, kept: (ptr: JoinPointer) => Promise<void> = async () => {}) => join.write(raw, kept, signal);

it("inserts the message with no labels and its Date header's time, keeps its id, then trashes it", async () => {
  const g = gmail();
  const order: string[] = [];
  const ptr = await write(g.join, joinRaw(ME), async (p) => { order.push(...g.calls.splice(0), `kept ${p.id}`); });
  expect(ptr).toEqual({ kind: "gmail", id: "ins1" });
  expect(g.inserts).toEqual([{ query: "?internalDateSource=dateHeader", labelIds: [] }]);
  // kept before the trash went
  expect(order).toEqual(["POST /messages?internalDateSource=dateHeader", "kept ins1"]);
  expect(g.calls).toEqual(["POST /messages/ins1/trash"]);
  expect([...g.messages.get("ins1")!.labels]).toEqual(["TRASH"]);
  const read = await g.join.read(ptr!, signal);
  expect(readJoinMessage(read!, ME)).not.toBeNull();
});

it("a quit between the insert and the trash is finished by hide; until then read finds nothing", async () => {
  const g = gmail();
  let kept: JoinPointer | undefined;
  await expect(write(g.join, joinRaw(ME), async (p) => { kept = p; throw new Error("quit"); })).rejects.toThrow("quit");
  expect([...g.messages.get(kept!.id)!.labels]).toEqual([]);
  expect(await g.join.read(kept!, signal)).toBeNull();
  await g.join.hide(kept!, signal);
  expect([...g.messages.get(kept!.id)!.labels]).toEqual(["TRASH"]);
  expect(await g.join.read(kept!, signal)).not.toBeNull();
  // again: nothing more to do; and one gone is fine
  g.calls.length = 0;
  await g.join.hide(kept!, signal);
  expect(g.calls).toEqual([`GET /messages/${kept!.id}?format=minimal`]);
  g.messages.delete(kept!.id);
  await g.join.hide(kept!, signal);
  await g.join.remove(kept!, signal);
  expect(await g.join.read(kept!, signal)).toBeNull();
});

it("reads only from Trash: a message in the Inbox, or someone's mail at the pointer, isn't one", async () => {
  const g = gmail();
  const inbox = g.plant(joinRaw(ME), ["TRASH", "INBOX"]);
  expect(await g.join.read({ kind: "gmail", id: inbox }, signal)).toBeNull();
  expect(await g.join.read({ kind: "gmail", id: "missing" }, signal)).toBeNull();
  await expect(g.join.read({ kind: "imap", id: "INBOX\n1\n1" }, signal)).rejects.toThrow();
});

it("remove only trashes (no full-mail scope), and never someone's own mail a pointer names", async () => {
  const g = gmail();
  const ptr = (await write(g.join, joinRaw(ME)))!;
  await g.join.remove(ptr, signal);
  expect(g.messages.has(ptr.id)).toBe(true);
  expect(g.calls.some((c) => c.startsWith("DELETE"))).toBe(false);
  const mail = g.plant(joinRaw(ME, { from: "stranger@example.test" }), ["INBOX"]);
  await g.join.remove({ kind: "gmail", id: mail }, signal);
  expect([...g.messages.get(mail)!.labels]).toEqual(["INBOX"]);
});

it("a sweep trashes untrashed leftovers older than `before`, and nothing else", async () => {
  const g = gmail();
  const leftover = g.plant(joinRaw(ME), []);
  const mail = g.plant(joinRaw(ME, { from: "stranger@example.test" }), ["INBOX"]);
  const before = Date.UTC(2026, 11, 9);
  await g.join.sweep(before, signal);
  const list = g.calls.find((c) => c.startsWith("GET /messages?"))!;
  expect(new URL(`https://x${list.slice(4)}`).searchParams.get("q")).toBe(`from:me to:me subject:Terno before:${before / 1000}`);
  expect(new URL(`https://x${list.slice(4)}`).searchParams.has("includeSpamTrash")).toBe(false);
  expect([...g.messages.get(leftover)!.labels]).toEqual(["TRASH"]);
  expect([...g.messages.get(mail)!.labels]).toEqual(["INBOX"]);
});

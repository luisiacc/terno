import type { MailWakeRequest } from "@terno/cloud-protocol";
import { createAccount, sqlDb } from "@terno/db";
import { afterEach, expect, it, vi } from "vitest";
import { CloudRequestError } from "../cloud/client";
import { assistedArrival, holdsMailPush, MailWatches, resolveMailHint, type MailAccess } from "./mail-wakes";
import { FakeShare } from "./testing/fake-share";
import { access, cleanup, onCleanup, openStore, yieldTurn } from "./testing/fixtures";

afterEach(cleanup);

const holds = "h".repeat(43);
const route = "r".repeat(43);
const day = 86400000;
const grant = () => new AbortController().signal;

async function setup(enabled = true, kind: "imap" | "outlook" = "outlook") {
  const store = openStore();
  const account = createAccount(sqlDb(store), { email: "one@example.com", displayName: "One", color: "brown", kind });
  const set = (phoneMailPush: boolean) => store.settings.set("app", { phoneMailPush });
  if (enabled) await set(true);
  const requestedMail = vi.fn(() => true);
  const link: MailAccess = {
    access: access(new FakeShare(), "inst_aaaaaaaa"),
    engine: { identity: Symbol(), epoch: 1, mailHandle: () => holds, requestedMail },
  };
  const now = Date.now();
  const renew = vi.fn(async () => ({ expires: now + 6 * day, subscription: "sub" }));
  const remove = vi.fn(async () => {});
  const available = vi.fn((): MailAccess | null => link);
  const ended = vi.fn();
  const watches = new MailWatches({
    ended, store, link: available, now: () => now,
    provider: async () => ({ async verify() {}, async sync() {}, async execute() {}, async close() {}, mailPush: { renew, remove } }),
  });
  onCleanup(() => watches.close());
  const post = vi.spyOn(link.access.client, "post").mockImplementation(async (_, data) => {
    const body = data as MailWakeRequest;
    if (body.op === "claim") return { lease: { claimed: true, expires: 0, route, subscription: null } };
    if (body.op === "listen" && !body.holds.length) return { removed: [{ holds, subscription: "sub" }] };
    return {};
  });
  const sent = () => post.mock.calls.map((c) => c[1] as MailWakeRequest);
  return { ended, store, watches, link, account, set, post, sent, requestedMail, renew, remove, available, now };
}

it("uses local consent after a lost hint, while a withdrawn phone or a rejected membership stays idle", async () => {
  const { link, store, post, set, account, sent } = await setup(false);
  const ready = vi.fn(async () => link);
  const hint = () => resolveMailHint(store, ready, grant());
  expect(await hint()).toBeNull();
  expect(ready).not.toHaveBeenCalled();
  await set(true);
  post.mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"));
  expect(await hint()).toMatchObject({ accounts: [], renew: false });
  post.mockRejectedValueOnce(new CloudRequestError("not_member", 403));
  expect(await hint()).toBeNull();
  post.mockResolvedValueOnce({ hints: [{ id: "one", holds }, { id: "two", holds: route }], renew: true });
  const pending = await hint();
  expect(pending).toMatchObject({ accounts: [{ id: "one", accountId: account.id }], renew: true });
  await pending!.ack(["one"]);
  expect(sent().at(-1)).toEqual({ op: "ack", ids: ["one"] });
});

it("a never-enabled phone makes no requests on launch, account changes or a scheduled grant", async () => {
  const { watches, account, link, post } = await setup(false);
  watches.changed();
  watches.accounts([account]);
  await watches.behind(link, grant());
  await yieldTurn();
  expect(post).not.toHaveBeenCalled();
});

it("shares a renewal with the returning foreground and overrides its deadline on Graph lifecycle events", async () => {
  const { watches, link, sent, renew, now } = await setup();
  const first = watches.behind(link, grant());
  watches.changed();
  await first;
  await watches.behind(link, grant());
  expect(sent()).toEqual([
    { op: "listen", epoch: 1, holds: [holds] }, { op: "claim", kind: "outlook", holds },
    { op: "commit", route, subscription: "sub", expires: now + 6 * day },
  ]);
  await watches.behind(link, grant(), true);
  expect(renew).toHaveBeenCalledTimes(2);
});

it("plan 540: back in front, a subscription Microsoft ended is made again, asked about once an hour (Codex review 10)", async () => {
  const { watches, link, sent, renew } = await setup();
  await watches.behind(link, grant());
  expect(renew).toHaveBeenCalledOnce();
  await watches.front();
  await watches.front();
  expect(sent().filter((b) => b.op === "hint")).toHaveLength(1);
  expect(renew).toHaveBeenCalledOnce();
  const later = await setup();
  later.post.mockResolvedValueOnce({ renew: true });
  await later.watches.front();
  await vi.waitFor(() => expect(later.renew).toHaveBeenCalledOnce());
  // nothing to renew: an account with no such subscription asks nothing
  const imap = await setup(true, "imap");
  await imap.watches.front();
  expect(imap.post).not.toHaveBeenCalled();
});

it("cancels a background registration on opt-out and reconciles the latest choice", async () => {
  const { watches, link, post, sent, renew, set } = await setup();
  post.mockImplementationOnce(async (_, __, ___, ____, signal) => {
    await new Promise<void>((resolve) => signal!.addEventListener("abort", () => resolve()));
    signal!.throwIfAborted();
  });
  const pending = watches.behind(link, grant());
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
  await set(false);
  watches.changed(true);
  await pending;
  await yieldTurn();
  expect(sent().slice(0, 2)).toEqual([{ op: "listen", epoch: 1, holds: [holds] }, { op: "listen", epoch: 1, holds: [] }]);
  expect(renew).not.toHaveBeenCalled();
});

it("persists an offline withdrawal, retries a failed DELETE on reconnect and then stays quiet", async () => {
  const { watches, link, available, remove, set, sent, store, ended } = await setup();
  await watches.behind(link, grant());
  available.mockReturnValue(null);
  await set(false);
  watches.changed(true);
  remove.mockRejectedValueOnce(new Error("offline"));
  available.mockReturnValue(link);
  watches.changed();
  await yieldTurn();
  expect(await store.settings.get("mail-watch-listening", false)).toBe(true);
  // plan 540: a phone alone stays registered until its mailboxes are let go
  expect(await holdsMailPush(store)).toBe(true);
  expect(ended).not.toHaveBeenCalled();
  available.mockReturnValue(null);
  watches.changed();
  available.mockReturnValue(link);
  watches.changed();
  await yieldTurn();
  expect(remove).toHaveBeenCalledTimes(2);
  expect(sent().at(-1)).toEqual({ op: "retired", holds, subscription: "sub" });
  expect(await store.settings.get("mail-watch-listening", false)).toBe(false);
  expect(await holdsMailPush(store)).toBe(false);
  expect(ended).toHaveBeenCalledOnce();
  const count = sent().length;
  watches.changed(true);
  await yieldTurn();
  expect(sent()).toHaveLength(count);
});

it("a desktop checks only consenting live IMAP arrivals and sends just a handle for a fresh Inbox insert", async () => {
  const { link, store, account, requestedMail, sent, now } = await setup(false, "imap");
  const synced = { ...account, syncState: { ...account.syncState, lastSyncAt: now - day } };
  const arrivals = vi.spyOn(store.sync, "arrivals").mockImplementation(async (ids) => ids.map((id) => ({
    accountId: account.id, date: now, inInbox: id === 129, isRead: false, isSent: id === 1, isSpam: id === 2,
  } as Awaited<ReturnType<typeof store.sync.arrivals>>[number])));
  const check = (ids: number[]) => assistedArrival(link, store, synced, ids, grant(), now);
  expect(await assistedArrival(link, store, account, [129], grant(), now)).toBe(false);
  requestedMail.mockReturnValueOnce(false);
  expect(await check([129])).toBe(false);
  expect(arrivals).not.toHaveBeenCalled();
  expect(await check([1, 2])).toBe(false);
  expect(await check(Array.from({ length: 260 }, (_, i) => i + 1))).toBe(true);
  expect(sent()).toEqual([{ op: "arrived", holds }]);
});

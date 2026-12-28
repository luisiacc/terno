import { fromBase64Url } from "@terno/cloud-protocol";
import { createAccount, ingestMessages, sqlDb, type IncomingMessage } from "@terno/db";
import type { MailStore } from "@terno/store";
import { openNotice } from "@terno/sync";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ALERT_HOLD_MS, AlertedPhone, PhoneAlerts, type NoticeKeys } from "./alerts";
import { FakeShare } from "./testing/fake-share";
import { cleanup, codeShown, macOn, until, yieldTurn } from "./testing/fixtures";

/** Plan 540 stage 3: a Mac that is awake and the person's phone, over the share object's contract: one email is said once. */
afterEach(cleanup);

const ME = { kind: "gmail" as const, email: "me@example.com" };
const mail = (accountId: number, n: number, over: Partial<IncomingMessage> = {}): IncomingMessage => ({
  accountId, providerMsgId: `p${n}`, providerThreadId: null, rfcMessageId: `<m${n}@x>`, inReplyTo: null, references: [],
  from: { name: "Dana Whitfield", email: "dana@else.example" }, to: [{ name: "Me", email: ME.email }], cc: [], bcc: [],
  subject: `Contract ${n}`, date: Date.now() - 1000, snippet: "", bodyText: "Please sign.", bodyHtml: null, bodyState: "full", listId: null,
  isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 10, ...over,
});

async function together() {
  const share = new FakeShare();
  let speaker: PhoneAlerts | null = null;
  let asker: AlertedPhone | null = null;
  const token = { token: "ab".repeat(32), sandbox: true };
  const mac = macOn(share, { install: "inst_oooooooo", name: "Studio", held: [ME], alerting: { alertingChanged: () => void speaker?.attention.refresh() } });
  const phone = macOn(share, { install: "inst_nnnnnnnn", name: "iPhone", held: [ME], watchPhone: (tell) => (tell(token), () => {}), alerting: { alerts: () => asker?.wants ?? [] } });
  await mac.devices.start();
  await phone.devices.start();
  await phone.devices.enterCode(await codeShown(mac, phone));
  await phone.devices.records()!.settled();

  const [macAccount, phoneAccount] = [mac, phone].map((m) => createAccount(sqlDb(m.store), { ...ME, displayName: "Me", color: "blue" }).id) as [number, number];
  const kept: (NoticeKeys | null)[] = [];
  const port = { allow: true, shown: [] as string[], covered: [] as string[][] };
  asker = new AlertedPhone({
    store: phone.store,
    port: { allowed: async () => port.allow, keep: async (k) => void kept.push(k), shown: async () => port.shown, covered: async (ids) => void port.covered.push(ids) },
    link: () => phone.devices.alertLink(),
    changed: () => phone.devices.updateListener(),
  });
  // the Mac's clock and timers, moved by hand: nothing waits 30 s here
  let now = 0;
  const due: { at: number; fn: () => void }[] = [];
  const counted = { on: true, reading: false };
  speaker = new PhoneAlerts({
    store: mac.store, engine: () => mac.devices.records(), now: Date.now, yieldTurn,
    whatMatters: async (rows) => ({ counted: new Set(counted.on ? rows.map((r) => r.id) : []), reading: new Set(counted.reading ? rows.map((r) => r.id) : []) }),
    timers: { now: () => now, clearTimeout: (t) => void due.splice(due.indexOf(t as never), 1), setTimeout: (fn, ms) => { const t = { at: now + ms, fn }; due.push(t); return t; } },
  });
  const quiet = async () => { for (let i = 0; i < 30; i++) await yieldTurn(); };
  const pass = async (n: number, over: Partial<IncomingMessage> = {}) => {
    const arrivals = speaker!.attention.beginPass(macAccount);
    const ids = ingest(mac.store, mail(macAccount, n, over));
    arrivals.add(ids);
    arrivals.end();
    await quiet();
    return ids[0]!;
  };
  const advance = async (ms: number) => {
    now += ms;
    for (const t of due.splice(0).filter((x) => x.at <= now || (due.push(x), false))) t.fn();
    await quiet();
  };
  /** the phone asks, and the Mac hears of it */
  const asked = async () => {
    await asker!.refresh();
    await until(() => share.wants.get("inst_nnnnnnnn")?.join() === asker!.wants.join(), () => [...share.wants]);
    await mac.devices.records()!.pull();
    await quiet();
  };
  speaker.attention.prime(macAccount);
  await speaker.attention.refresh();
  return { share, mac, phone, asker, speaker, port, kept, counted, quiet, pass, advance, asked, phoneAccount, macAccount };
}

const ingest = (store: MailStore, message: IncomingMessage) => ingestMessages(sqlDb(store), [message]).inserted;

describe("alerts from a Mac that is awake", () => {
  it("nothing is read or sent until a phone asks; then one sealed alert, half a minute later, that only that phone opens", async () => {
    const t = await together();
    await t.pass(1);
    await t.advance(ALERT_HOLD_MS);
    expect(t.share.alerts).toEqual([]);

    await t.asked();
    expect(t.asker.wants).toHaveLength(1);
    await t.pass(2);
    await t.advance(ALERT_HOLD_MS - 1);
    expect(t.share.alerts).toEqual([]);
    await t.advance(1);
    await until(() => t.share.alerts.length === 1, () => t.share.calls.slice(-5));
    const [a] = t.share.alerts;
    expect(JSON.stringify(a)).not.toMatch(/Dana|Contract|example/);
    const keys = t.kept.at(-1)!;
    expect(await openNotice(fromBase64Url(keys.key)!, { install: keys.install, epoch: keys.epoch, id: a!.id }, fromBase64Url(a!.ct)!)).toEqual({ sender: "Dana Whitfield", subject: "Contract 2", holds: t.asker.wants[0], ref: "m2@x" });
    expect(await t.asker.where({ holds: a!.holds })).toEqual({ accountId: t.phoneAccount, threadId: null });
    expect(await t.asker.where({ holds: "another" })).toBeNull();
  });

  it("each email has its own half minute, and one read, archived or done at the Mac meanwhile is never sent", async () => {
    const t = await together();
    await t.asked();
    await t.pass(1);
    const read = await t.pass(2);
    await t.advance(20_000);
    await t.pass(3);
    sqlDb(t.mac.store).prepare("UPDATE messages SET is_read = 1 WHERE id = ?").run(read);
    await t.advance(10_000);
    await until(() => t.share.alerts.length === 1, () => t.share.alerts.length);
    t.counted.on = false;
    await t.advance(20_000);
    expect(t.share.alerts).toHaveLength(1);
  });

  it("the first email of a pass that heard a phone wants alerts is sent, and one read slowly still waits its half minute (second Codex review 3, 5)", async () => {
    const t = await together();
    const arrivals = t.speaker.attention.beginPass(t.macAccount);
    await t.asked();
    arrivals.add(ingest(t.mac.store, mail(t.macAccount, 1)));
    arrivals.end();
    await t.quiet();
    await t.advance(ALERT_HOLD_MS);
    await until(() => t.share.alerts.length === 1, () => t.share.alerts.length);

    Object.assign(t.counted, { on: false, reading: true });
    const id = await t.pass(2);
    await t.advance(ALERT_HOLD_MS + 5000);
    Object.assign(t.counted, { on: true, reading: false });
    t.speaker.attention.readerLooked(id);
    await t.quiet();
    const say = vi.spyOn(t.mac.devices.records()!, "alert");
    await t.advance(ALERT_HOLD_MS - 1);
    // long enough for one sent too soon to be on its way
    await new Promise((r) => setTimeout(r, 50));
    expect(say).not.toHaveBeenCalled();
    await t.advance(1);
    await until(() => t.share.alerts.length === 2, () => t.share.alerts.length);
  });

  it("settings sync off: on the Mac nothing more is read for the phone, on the phone its extension lets go of the key (second Codex review 6, 9)", async () => {
    const t = await together();
    await t.asked();
    const arrivals = vi.spyOn(t.mac.store.sync, "arrivals");
    await t.mac.devices.setSwitch("syncSettings", false);
    await t.pass(1);
    expect(arrivals).not.toHaveBeenCalled();

    expect(t.kept.at(-1)).not.toBeNull();
    await t.phone.devices.setSwitch("syncSettings", false);
    await t.asker.refresh();
    expect([t.kept.at(-1), t.asker.wants]).toEqual([null, []]);
  });

  it("the server out of reach, a switch turned off on the phone still takes the key from its extension (second Codex review 6)", async () => {
    const t = await together();
    await t.asked();
    const link = vi.spyOn(t.phone.devices, "alertLink").mockReturnValue(undefined);
    await t.phone.store.settings.set("app", { notificationPreview: false });
    await t.asker.refresh();
    expect(t.kept.at(-1)).toBeNull();
    link.mockRestore();
    await t.asker.refresh();
    expect(t.kept.at(-1)).toMatchObject({ preview: false });
    vi.spyOn(t.phone.devices, "alertLink").mockReturnValue(undefined);
    t.port.allow = false;
    await t.asker.refresh();
    expect(t.kept.at(-1)).toBeNull();
  });

  it("what the phone said by itself the Mac doesn't repeat, and what an alert showed the phone doesn't", async () => {
    const t = await together();
    await t.asked();
    const ids = ingest(t.phone.store, mail(t.phoneAccount, 1));
    const rows = await t.phone.store.sync.arrivals(ids);
    const { ids: names, shown } = await t.asker.known(rows);
    expect(shown.size).toBe(0);
    await t.asker.said([...names.values()], [...names.values()][0]!);
    await t.pass(1);
    await t.advance(ALERT_HOLD_MS);
    await until(() => t.share.calls.some((c) => c.route === "alert"), () => t.share.calls.slice(-5));
    expect(t.share.alerts).toEqual([]);

    // the other way: the Mac's alert has the very id the phone would use
    await t.pass(2);
    await t.advance(ALERT_HOLD_MS);
    await until(() => t.share.alerts.length === 1, () => t.share.alerts.length);
    t.port.shown = [t.share.alerts[0]!.id];
    const second = await t.phone.store.sync.arrivals(ingest(t.phone.store, mail(t.phoneAccount, 2)));
    const known = await t.asker.known(second);
    expect(known.shown.has(known.ids.get(second[0]!.id)!)).toBe(true);
  });

  it("where an alert's mail is on the phone: by the message its words named, or, unopened, by its id alone", async () => {
    const t = await together();
    await t.asked();
    await t.pass(1);
    await t.advance(ALERT_HOLD_MS);
    await until(() => t.share.alerts.length === 1, () => t.share.alerts.length);
    const { id, holds } = t.share.alerts[0]!;
    // its mail isn't on the phone yet
    ingest(t.phone.store, mail(t.phoneAccount, 2));
    expect(await t.asker.where({ id })).toBeNull();
    expect(await t.asker.where({ holds, ref: "m1@x" })).toEqual({ accountId: t.phoneAccount, threadId: null });
    const [row] = await t.phone.store.sync.arrivals(ingest(t.phone.store, mail(t.phoneAccount, 1)));
    const here = { accountId: t.phoneAccount, threadId: row!.threadId };
    expect(await t.asker.where({ id })).toEqual(here);
    expect(await t.asker.where({ holds, ref: "m1@x" })).toEqual(here);
    expect(await t.asker.where({ id: "another" })).toBeNull();
    // looked for only where it's asked to be: a mailbox, or the conversations just read
    expect(await t.asker.where({ id }, { accounts: [] })).toBeNull();
    expect(await t.asker.where({ id }, { threads: [here.threadId + 1] })).toBeNull();
    // answered since: it's no longer its conversation's newest
    const [later] = await t.phone.store.sync.arrivals(ingest(t.phone.store, mail(t.phoneAccount, 3, { subject: "Re: Contract 1", inReplyTo: "<m1@x>", references: ["<m1@x>"] })));
    expect(later!.threadId).toBe(here.threadId);
    expect(await t.asker.where({ id })).toEqual(here);
    expect(await t.asker.where({ id }, { threads: [here.threadId] })).toEqual(here);
  });

  it("alerts still in general words go once the phone says their emails together; one alone took its alert's place", async () => {
    const t = await together();
    await t.asked();
    const [a, b] = ["a", "b"].map((x) => x.repeat(43)) as [string, string];
    await t.asker.said([a], a);
    expect(t.port.covered).toEqual([]);
    await t.asker.said([a, b], "mail-1");
    // one of two has no Message-ID, so no id to share
    await t.asker.said([a], "mail-2");
    expect(t.port.covered).toEqual([[a, b], [a]]);
  });

  it("notifications off, on the phone or in iOS, means it asks for none and its extension keeps no key; a moment's doubt changes nothing", async () => {
    const t = await together();
    await t.asked();
    expect(t.kept.at(-1)).toMatchObject({ install: "inst_nnnnnnnn", epoch: 1, preview: true });
    await t.phone.store.settings.set("app", { notificationPreview: false });
    await t.asker.refresh();
    expect(t.kept.at(-1)).toMatchObject({ preview: false });
    t.port.allow = false;
    await t.asked();
    expect([t.kept.at(-1), t.asker.wants]).toEqual([null, []]);
    await t.pass(1);
    await t.advance(ALERT_HOLD_MS);
    expect(t.share.calls.filter((c) => c.route === "alert")).toEqual([]);

    t.port.allow = true;
    await t.asked();
    const before = t.kept.length;
    vi.spyOn(t.phone.devices, "alertLink").mockReturnValue(undefined);
    await t.asker.refresh();
    expect(t.kept).toHaveLength(before);
    expect(t.asker.wants).toHaveLength(1);
  });
});

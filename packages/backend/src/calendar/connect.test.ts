// Plan 475 stage 2: connecting a Google account's calendar end to end: the consent asks mail's and the calendar's scopes,
// what Google granted decides (refused: the stored credential and mail stay exactly as they were), a reconnect of mail
// keeps asking for a connected calendar, and the calendars it lists are read through the account's own tokens.
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { ProviderError, type GmailConnectResult, type ProviderRegistry } from "@terno/mail";
import { L } from "@terno/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../backend";

const TEST_GOOGLE = { preferred: "synthetic-client", clients: [{ clientId: "synthetic-client", clientSecret: "" }] };
const MAIL = "https://www.googleapis.com/auth/gmail.modify";
const CALENDAR = ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.calendarlist.readonly"];
const identity = { email: "sam@gmail.com", name: "Sam", sub: "google-subject", emailVerified: true };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

/** A synthetic Google Calendar: one calendar, one event. */
async function fakeGoogle(): Promise<{ root: string; asked: string[]; tokens: string[] }> {
  const asked: string[] = [];
  const tokens: string[] = [];
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url!, "http://x");
    asked.push(url.pathname);
    tokens.push(String(req.headers.authorization));
    res.setHeader("content-type", "application/json");
    if (url.pathname.endsWith("/users/me/calendarList")) return void res.end(JSON.stringify({ items: [{ id: "sam@gmail.com", summary: "Sam", timeZone: "UTC", accessRole: "owner", primary: true, selected: true }] }));
    if (url.pathname.endsWith("/events")) return void res.end(JSON.stringify({ items: [{ id: "e1", iCalUID: "e1@google.com", status: "confirmed", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" }, etag: "\"1\"" }], nextSyncToken: "s1", timeZone: "UTC" }));
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise((r) => server.close(() => r())));
  return { root: `http://127.0.0.1:${(server.address() as AddressInfo).port}/calendar/v3`, asked, tokens };
}

async function setup() {
  const google = await fakeGoogle();
  let granted = [MAIL, ...CALENDAR];
  let refresh = "first-refresh";
  const connect = vi.fn<ProviderRegistry["connectGmail"]>(async () => ({ ...identity, refreshToken: refresh, grantedScopes: granted }) as GmailConnectResult);
  const providers: ProviderRegistry = {
    create: () => ({ async verify() {}, async sync() {}, async execute() {}, async close() {}, authorization: { token: async () => "lent-token", invalidate() {} } }),
    async verifyImap() {},
    connectGmail: connect,
  };
  const dir = mkdtempSync(join(tmpdir(), "terno-gcal-connect-"));
  const backend = new Backend({ googleClients: TEST_GOOGLE, dbPath: join(dir, "test.db"), version: "test", cipher: plaintextCipher, providers, openExternal: async () => {}, now: () => Date.UTC(2027, 0, 20), autoSync: false, googleCalendarRoot: google.root });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "w", origin: "renderer" });
  const client = new RpcClient(c);
  cleanups.push(async () => { await backend.stop(); rmSync(dir, { recursive: true, force: true }); });
  granted = [MAIL];
  const account = await client.call("accounts.connectGmail", {});
  granted = [MAIL, ...CALENDAR];
  await client.call("settings.update", { calendarEnabled: true });
  const secret = () => backend.store.secrets.get(`account:${account.id}:refreshToken`);
  return { backend, client, connect, google, account, secret, grant: (g: string[]) => (granted = g), refreshTo: (r: string) => (refresh = r) };
}

const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 200 && !(await check()); i++) await new Promise((r) => setTimeout(r, 10));
};

describe("connecting a Google calendar (plan 475 stage 2)", () => {
  it("one consent for mail and the calendar: granted, the account's calendars are read with its own tokens and shown", async () => {
    const t = await setup();
    expect(t.connect.mock.calls[0]![0]).not.toHaveProperty("calendar");
    t.refreshTo("with-calendar");
    const state = await t.client.call("calendar.connect", { accountId: t.account.id });
    expect(t.connect.mock.calls[1]![0]).toMatchObject({ calendar: true, loginHint: "sam@gmail.com" });
    expect(state.connections).toEqual([expect.objectContaining({ accountId: t.account.id, provider: "google", grant: "granted" })]);
    expect(new TextDecoder().decode(await t.secret())).toContain("with-calendar");
    await until(async () => (await t.client.call("calendar.state", {})).connections.some((c) => c.checkedAt !== null));
    const google = (await t.client.call("calendar.state", {})).calendars.find((c) => c.source === "google")!;
    expect(google.createKey).toBeUndefined();
    expect(google.deleteKey).toBeUndefined();
    const key = (await t.backend.store.calendar.calendar(google.id))!.syncId;
    await expect(t.client.call("calendar.createCalendar", { id: google.id, key, name: "Trips" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(google).toMatchObject({ sharing: { provider: "google", calendarId: "sam@gmail.com" }, accountId: t.account.id, name: "Sam", writable: true });
    await until(async () => (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) })).length > 0);
    expect((await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) })).map((i) => i.title)).toEqual(["Standup"]);
    expect(new Set(t.google.tokens)).toEqual(new Set(["Bearer lent-token"]));
    const sharing = async () => (await t.client.call("calendar.state", {})).calendars.find((c) => c.id === google.id)?.sharing;
    await t.backend.store.accounts.setSyncState(t.account.id, { authRequired: true });
    expect(await sharing()).toBeUndefined();
    await t.backend.calendar.remote.setGrant(t.account.id, "refused");
    await t.backend.store.accounts.setSyncState(t.account.id, { authRequired: false });
    await t.backend.calendar.remote.setGrant(t.account.id, "granted");
    expect(await sharing()).toBeUndefined();
    await t.backend.calendar.remote.sync(t.account.id, true);
    expect(await sharing()).toEqual(google.sharing);
  });

  it("a consent without the calendar changes nothing: the mail credential and account stay, and it says why", async () => {
    const t = await setup();
    const before = await t.secret();
    const stamp = await t.backend.store.accounts.stamp(t.account.id);
    t.grant([MAIL]);
    t.refreshTo("mail-only");
    const told: unknown[] = [];
    t.client.on("calendar", (s) => told.push(s.connections[0]?.grant));
    await expect(t.client.call("calendar.connect", { accountId: t.account.id })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("Google didn’t allow access to your calendar") });
    // every window hears of it, not only the one that asked (plan 532)
    expect(told).toContain("refused");
    expect(await t.secret()).toEqual(before);
    expect(await t.backend.store.accounts.stamp(t.account.id)).toEqual(stamp);
    expect((await t.client.call("calendar.state", {})).connections[0]).toMatchObject({ grant: "refused" });
    expect((await t.client.call("app.bootstrap", {})).accounts[0]!.syncState.authRequired).toBeFalsy();
    expect(t.google.asked).toEqual([]);
  });

  it("a mail reconnect the provider refuses for the calendar's sake refuses the calendar, so the next one is mail's alone; Calendar off asks for mail's only (Astra's stage 2 review #6)", async () => {
    const t = await setup();
    await t.client.call("calendar.connect", { accountId: t.account.id });
    // an administrator's policy blocks the calendar: Google refuses the whole sign-in
    t.connect.mockImplementationOnce(async () => { throw new ProviderError(L("errors.google.adminPolicy"), false); });
    await expect(t.client.call("accounts.reconnect", { id: t.account.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(t.connect.mock.calls.at(-1)![0]).toMatchObject({ calendar: true });
    expect((await t.client.call("calendar.state", {})).connections[0]).toMatchObject({ grant: "refused" });
    t.grant([MAIL]);
    t.refreshTo("mail-back");
    await t.client.call("accounts.reconnect", { id: t.account.id });
    expect(t.connect.mock.calls.at(-1)![0]).not.toHaveProperty("calendar");
    expect(new TextDecoder().decode(await t.secret())).toContain("mail-back");

    // connected again, then Calendar turned off on this device: a mail reconnect asks for mail's scopes alone
    t.grant([MAIL, ...CALENDAR]);
    await t.client.call("calendar.connect", { accountId: t.account.id });
    await t.client.call("settings.update", { calendarEnabled: false });
    await t.client.call("accounts.reconnect", { id: t.account.id });
    expect(t.connect.mock.calls.at(-1)![0]).not.toHaveProperty("calendar");
  });

  it("a mail reconnect of a connected account asks for the calendar too; granted without it, the calendar is refused and mail reconnects", async () => {
    const t = await setup();
    await t.client.call("calendar.connect", { accountId: t.account.id });
    t.grant([MAIL]);
    t.refreshTo("mail-again");
    await t.client.call("accounts.reconnect", { id: t.account.id });
    expect(t.connect.mock.calls.at(-1)![0]).toMatchObject({ calendar: true });
    expect(new TextDecoder().decode(await t.secret())).toContain("mail-again");
    expect((await t.client.call("calendar.state", {})).connections[0]).toMatchObject({ grant: "refused" });
    // refused: a later mail reconnect asks for mail's alone
    await t.client.call("accounts.reconnect", { id: t.account.id });
    expect(t.connect.mock.calls.at(-1)![0]).not.toHaveProperty("calendar");
  });

  it("the provider refusing the whole sign-in is remembered for an account being added, never for one already connected (plan 532)", async () => {
    const t = await setup();
    const refuse = async () => {
      t.connect.mockImplementationOnce(async () => { throw new ProviderError(L("errors.google.adminPolicy"), false); });
      await expect(t.client.call("calendar.connect", { accountId: t.account.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      return (await t.client.call("calendar.state", {})).connections[0]!.grant;
    };
    expect(await refuse()).toBe("refused");
    await t.client.call("calendar.connect", { accountId: t.account.id });
    expect(await refuse()).toBe("granted");
  });

  it("an account added while Calendar is open can have its calendars added at once (plan 532)", async () => {
    const t = await setup();
    const offered: number[] = [];
    t.client.on("calendar", (s) => offered.push(s.connections.length));
    t.connect.mockImplementationOnce(async () => ({ ...identity, email: "ana@gmail.com", sub: "another", refreshToken: "r", grantedScopes: [MAIL] }) as GmailConnectResult);
    await t.client.call("accounts.connectGmail", {});
    await until(async () => offered.includes(2));
    expect(offered).toContain(2);
  });

  // plan 533: Add account's Email + Calendar
  describe("an account added with its calendar", () => {
    const added = async (o: { granted?: string[]; on?: boolean }) => {
      const t = await setup();
      await t.client.call("accounts.remove", { id: t.account.id });
      await t.client.call("settings.update", { calendarEnabled: o.on ?? false });
      t.connect.mockClear();
      t.grant(o.granted ?? [MAIL, ...CALENDAR]);
      return t;
    };
    const settings = async (t: Awaited<ReturnType<typeof added>>) => (await t.client.call("app.bootstrap", {})).settings;

    it.each([false, true])("one sign-in for both: Calendar goes on, every window hears it, and its calendars are read (Calendar on before: %s)", async (on) => {
      const t = await added({ on });
      const heard: boolean[] = [];
      t.client.on("settings", (s) => heard.push(s.calendarEnabled));
      const account = await t.client.call("accounts.connectGmail", { calendar: true });
      expect(account).toMatchObject({ email: "sam@gmail.com", calendar: true });
      expect(t.connect).toHaveBeenCalledTimes(1);
      expect(t.connect.mock.calls[0]![0]).toMatchObject({ calendar: true });
      expect((await settings(t)).calendarEnabled).toBe(true);
      await until(async () => (await t.client.call("calendar.state", {})).calendars.some((c) => c.source === "google" && c.accountId === account.id));
      expect((await t.client.call("calendar.state", {})).calendars.map((c) => c.name)).toContain("Sam");
      if (!on) await until(async () => heard.length > 0);
      expect(heard.at(-1) ?? on).toBe(true);
    });

    it("mail allowed and the calendar not: the account is in, and says its calendar isn't; its row can be asked again", async () => {
      const t = await added({ granted: [MAIL] });
      const account = await t.client.call("accounts.connectGmail", { calendar: true });
      expect(account.calendar).toBe(false);
      expect((await t.client.call("calendar.state", {})).connections).toEqual([expect.objectContaining({ accountId: account.id, grant: "refused" })]);
      expect(t.google.asked).toEqual([]);
    });

    it("an organization refusing both together adds nothing, and says to connect the mail alone; a person's own no stays theirs", async () => {
      const t = await added({});
      t.connect.mockImplementationOnce(async () => { throw new ProviderError(L("errors.google.adminPolicy"), false); });
      await expect(t.client.call("accounts.connectGmail", { calendar: true })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("Choose Email above") });
      t.connect.mockImplementationOnce(async () => { throw new ProviderError(L("errors.google.denied"), false); });
      await expect(t.client.call("accounts.connectGmail", { calendar: true })).rejects.toMatchObject({ message: "Google access was denied." });
      const { accounts, settings: now } = await t.client.call("app.bootstrap", {});
      expect([accounts, now.calendarEnabled]).toEqual([[], false]);
    });

    it("Calendar failing to come on never fails the account", async () => {
      const t = await added({});
      vi.spyOn(t.backend.settingsCommands, "update").mockRejectedValueOnce(new Error("disk"));
      expect((await t.client.call("accounts.connectGmail", { calendar: true })).calendar).toBe(false);
      expect((await t.client.call("app.bootstrap", {})).accounts).toHaveLength(1);
    });

    it("Email alone asks for mail's scopes and leaves Calendar as it was", async () => {
      const t = await added({ granted: [MAIL] });
      expect(await t.client.call("accounts.connectGmail", {})).not.toHaveProperty("calendar");
      expect(t.connect.mock.calls[0]![0]).not.toHaveProperty("calendar");
      expect((await settings(t)).calendarEnabled).toBe(false);
    });

    it("an account here already says where its calendars are added, unless they're in", async () => {
      const t = await setup();
      const again = () => t.client.call("accounts.connectGmail", { calendar: true });
      await expect(again()).rejects.toMatchObject({ message: "sam@gmail.com is already connected. Add its calendars in Settings → Calendar." });
      await t.client.call("calendar.connect", { accountId: t.account.id });
      await expect(again()).rejects.toMatchObject({ message: "sam@gmail.com is already connected." });
    });

    it.each([false, true])("an IMAP account gets its Terno calendar before it says so; the same address added twice shares it (Calendar on before: %s)", async (on) => {
      const t = await added({ on });
      const server = { host: "imap.example.com", port: 993, secure: true, user: "ana@example.com" };
      const add = () => t.client.call("accounts.addImap", { email: "ana@example.com", displayName: "Ana", imap: server, smtp: { ...server, host: "smtp.example.com", port: 465 }, password: "invented", calendar: true });
      const account = await add();
      expect(account.calendar).toBe(true);
      const its = async () => (await t.client.call("calendar.state", {})).calendars.filter((c) => c.accountId !== null).map((c) => [c.source, c.accountId]);
      expect(await its()).toEqual([["local", account.id]]);
      expect((await add()).calendar).toBe(true);
      expect(await its()).toEqual([["local", account.id]]);
    });
  });

  it("disconnecting removes the account's calendars here and forgets the grant; Calendar off refuses connecting", async () => {
    const t = await setup();
    await t.client.call("calendar.connect", { accountId: t.account.id });
    await until(async () => (await t.client.call("calendar.state", {})).calendars.some((c) => c.source === "google"));
    const { state, kept } = await t.client.call("calendar.disconnect", { accountId: t.account.id });
    expect(kept).toBe(0);
    expect(state.calendars.filter((c) => c.source === "google")).toEqual([]);
    expect(state.connections[0]).toMatchObject({ grant: "none" });
    await t.client.call("settings.update", { calendarEnabled: false });
    await expect(t.client.call("calendar.connect", { accountId: t.account.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

// Plan 475 stage 3: connecting an Outlook account's calendar end to end: Microsoft's consent asks mail's scopes and the
// calendar's, what Microsoft granted decides (refused: the stored credential and mail stay exactly as they were), a mail
// reconnect keeps asking for a connected calendar, and the calendars are read through the account's own tokens.
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import type { MicrosoftConnectResult, ProviderRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../backend";

const TEST_MICROSOFT = { preferred: "synthetic-client", clients: [{ clientId: "synthetic-client", clientSecret: "" }] };
const MAIL = ["openid", "profile", "email", "https://graph.microsoft.com/Mail.ReadWrite", "https://graph.microsoft.com/Mail.Send", "https://graph.microsoft.com/User.Read"];
const CALENDAR = "https://graph.microsoft.com/Calendars.ReadWrite";
const SUBJECT = "9188040d-6c67-4c5b-b112-36a304b66dad:00000000-0000-0000-0000-0000000000aa";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

/** A synthetic Graph: the default calendar, one event in its window. */
async function fakeGraph(): Promise<{ root: string; asked: string[]; tokens: string[]; prefer: string[]; rights: { canEdit: boolean; deletes: number; throttle: boolean } }> {
  const asked: string[] = [];
  const tokens: string[] = [];
  const prefer: string[] = [];
  const rights = { canEdit: true, deletes: 0, throttle: false };
  let extra: { id: string; name: string; isDefaultCalendar: boolean; canEdit: boolean; owner: { address: string } } | undefined;
  let root = "";
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url!, "http://x");
    asked.push(url.pathname);
    tokens.push(String(req.headers.authorization));
    prefer.push(String(req.headers.prefer));
    res.setHeader("content-type", "application/json");
    if (rights.throttle) {
      res.statusCode = 429;
      res.setHeader("retry-after", "120");
      return void res.end("{}");
    }
    if (rights.deletes && url.pathname === "/v1.0/me/calendars") {
      res.statusCode = 503;
      return void res.end("{}");
    }
    if (url.pathname === "/v1.0/me/calendars" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        extra = { id: "secondary", name: JSON.parse(body).name, isDefaultCalendar: false, canEdit: true, owner: { address: "sam@outlook.com" } };
        res.statusCode = 201;
        res.end(JSON.stringify(extra));
      });
      return;
    }
    if (url.pathname === "/v1.0/me/calendars/secondary") {
      if (req.method === "DELETE") {
        rights.deletes++;
        extra = undefined;
        res.statusCode = 204;
        return void res.end();
      }
      return void res.end(JSON.stringify({ ...extra, canEdit: rights.canEdit }));
    }
    if (url.pathname === "/v1.0/me/calendars/secondary/calendarView") return void res.end(JSON.stringify({ value: [] }));
    if (url.pathname === "/v1.0/me/calendars") return void res.end(JSON.stringify({ value: [{ id: "def", name: "Calendar", isDefaultCalendar: true, canEdit: true, canShare: true, owner: { address: "sam@outlook.com" } }, ...(extra ? [extra] : [])] }));
    if (url.pathname === "/v1.0/me/calendarView/delta") return void res.end(JSON.stringify({ value: [{ id: "e1", iCalUId: "e1-uid", changeKey: "ck", type: "singleInstance", subject: "Standup", start: { dateTime: "2027-02-01T09:00:00.0000000", timeZone: "UTC" }, end: { dateTime: "2027-02-01T09:15:00.0000000", timeZone: "UTC" }, originalStartTimeZone: "UTC" }], "@odata.deltaLink": `${root}/me/calendarView/delta?$deltatoken=d1` }));
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise((r) => server.close(() => r())));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1.0`;
  return { root, asked, tokens, prefer, rights };
}

async function setup() {
  const graph = await fakeGraph();
  let granted = [...MAIL, CALENDAR];
  let refresh = "first-refresh";
  const connect = vi.fn<NonNullable<ProviderRegistry["connectMicrosoft"]>>(async () => ({ email: "sam@outlook.com", name: "Sam", refreshToken: refresh, subject: SUBJECT, tenant: "consumers", grantedScopes: granted }) as MicrosoftConnectResult);
  const providers: ProviderRegistry = {
    create: () => ({ async verify() {}, async sync() {}, async execute() {}, async close() {}, authorization: { token: async () => "lent-token", invalidate() {} } }),
    async verifyImap() {},
    connectGmail: async () => { throw new Error("not Google"); },
    connectMicrosoft: connect,
  };
  const dir = mkdtempSync(join(tmpdir(), "terno-graphcal-connect-"));
  const backend = new Backend({ microsoftClients: TEST_MICROSOFT, dbPath: join(dir, "test.db"), version: "test", cipher: plaintextCipher, providers, openExternal: async () => {}, now: () => Date.UTC(2027, 0, 20), autoSync: false, microsoftGraphRoot: graph.root });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "w", origin: "renderer" });
  const client = new RpcClient(c);
  cleanups.push(async () => { await backend.stop(); rmSync(dir, { recursive: true, force: true }); });
  granted = MAIL;
  const account = await client.call("accounts.connectMicrosoft", {});
  granted = [...MAIL, CALENDAR];
  await client.call("settings.update", { calendarEnabled: true });
  const secret = () => backend.store.secrets.get(`account:${account.id}:refreshToken`);
  return { backend, client, connect, graph, account, secret, grant: (g: string[]) => (granted = g), refreshTo: (r: string) => (refresh = r) };
}

const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 200 && !(await check()); i++) await new Promise((r) => setTimeout(r, 10));
};

describe("connecting an Outlook calendar (plan 475 stage 3)", () => {
  it("creates and deletes in Outlook, checking fresh rights before deletion", async () => {
    const t = await setup();
    t.refreshTo("with-calendar");
    await t.client.call("calendar.connect", { accountId: t.account.id });
    const list = async () => (await t.client.call("calendar.state", {})).calendars.filter((c) => c.source === "graph");
    await until(async () => !!(await list())[0]?.createKey);
    const parent = (await list())[0]!;
    expect(parent.deleteKey).toBeUndefined();
    expect(await t.client.call("calendar.createCalendar", { id: parent.id, key: parent.createKey!, name: "Travel" })).toEqual({ refreshed: true });
    const child = (await list()).find((c) => c.name === "Travel")!;
    const remove = { id: child.id, key: child.deleteKey!, name: child.name };
    t.graph.rights.canEdit = false;
    await expect(t.client.call("calendar.deleteCalendar", remove)).rejects.toThrow();
    expect(t.graph.rights.deletes).toBe(0);
    t.graph.rights.canEdit = true;
    expect(await t.client.call("calendar.deleteCalendar", remove)).toEqual({ refreshed: true });
    expect(t.graph.rights.deletes).toBe(1);
    expect(await list()).toEqual([parent]);
  });

  it("honors Outlook's cooldown across all calendar mutations", async () => {
    const t = await setup();
    t.refreshTo("with-calendar");
    await t.client.call("calendar.connect", { accountId: t.account.id });
    const parent = async () => (await t.client.call("calendar.state", {})).calendars.find((c) => c.source === "graph");
    await until(async () => !!(await parent())?.createKey);
    const c = (await parent())!;
    const create = () => t.client.call("calendar.createCalendar", { id: c.id, key: c.createKey!, name: "Trips" });
    t.graph.rights.throttle = true;
    const initial = t.graph.asked.length;
    await expect(create()).rejects.toThrow(/limiting/);
    await expect(create()).rejects.toThrow(/limiting/);
    expect(t.graph.asked.length).toBe(initial + 1);
  });

  it("one consent for mail and the calendar: granted, the account's calendars are read with its own tokens (in UTC, immutable ids) and changeable here", async () => {
    const t = await setup();
    expect(t.connect.mock.calls[0]![0]).not.toHaveProperty("calendar");
    expect((await t.client.call("calendar.state", {})).connections).toEqual([expect.objectContaining({ accountId: t.account.id, provider: "outlook", grant: "none" })]);
    t.refreshTo("with-calendar");
    const state = await t.client.call("calendar.connect", { accountId: t.account.id });
    expect(t.connect.mock.calls[1]![0]).toMatchObject({ calendar: true, loginHint: "sam@outlook.com" });
    expect(state.connections).toEqual([expect.objectContaining({ accountId: t.account.id, provider: "outlook", grant: "granted" })]);
    expect(new TextDecoder().decode(await t.secret())).toContain("with-calendar");
    await until(async () => (await t.client.call("calendar.state", {})).connections.some((c) => c.checkedAt !== null));
    expect((await t.client.call("calendar.state", {})).calendars.find((c) => c.source === "graph")).toMatchObject({ accountId: t.account.id, name: "Calendar", primary: true, writable: true, sharing: { provider: "outlook", tenant: "consumers" } });
    const range = () => t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) });
    await until(async () => (await range()).length > 0);
    expect((await range()).map((i) => i.title)).toEqual(["Standup"]);
    expect(t.graph.asked).toEqual(["/v1.0/me/calendars", "/v1.0/me/calendarView/delta"]);
    expect(new Set(t.graph.tokens)).toEqual(new Set(["Bearer lent-token"]));
    expect(t.graph.prefer.every((p) => p.includes('outlook.timezone="UTC"') && p.includes('IdType="ImmutableId"'))).toBe(true);
  });

  it("an account added with its calendar: one sign-in, and the grant is kept before anything hears of the account (plan 533)", async () => {
    const t = await setup();
    await t.client.call("accounts.remove", { id: t.account.id });
    await t.client.call("settings.update", { calendarEnabled: false });
    t.connect.mockClear();
    t.grant([...MAIL, CALENDAR]);
    const starting: unknown[] = [];
    const emit = t.backend.emitAccounts.bind(t.backend);
    vi.spyOn(t.backend, "emitAccounts").mockImplementationOnce(async () => {
      starting.push(...(await t.backend.store.accounts.list()).map((a) => t.backend.calendar.remote.grantOf(a.id)));
      return emit();
    });
    const account = await t.client.call("accounts.connectMicrosoft", { calendar: true });
    expect(account.calendar).toBe(true);
    expect(starting).toEqual(["granted"]);
    expect(t.connect).toHaveBeenCalledTimes(1);
    expect(t.connect.mock.calls[0]![0]).toMatchObject({ calendar: true });
    await until(async () => (await t.client.call("calendar.state", {})).calendars.some((c) => c.source === "graph" && c.accountId === account.id));
    expect((await t.client.call("calendar.state", {})).calendars.some((c) => c.source === "graph" && c.accountId === account.id)).toBe(true);
  });

  it("a consent without the calendar changes nothing: the mail credential and account stay, and it says why in Microsoft's words", async () => {
    const t = await setup();
    const before = await t.secret();
    const stamp = await t.backend.store.accounts.stamp(t.account.id);
    t.grant(MAIL);
    t.refreshTo("mail-only");
    await expect(t.client.call("calendar.connect", { accountId: t.account.id })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("Microsoft didn’t allow access to your calendar") });
    expect(await t.secret()).toEqual(before);
    expect(await t.backend.store.accounts.stamp(t.account.id)).toEqual(stamp);
    expect((await t.client.call("calendar.state", {})).connections[0]).toMatchObject({ grant: "refused" });
    expect(t.graph.asked).toEqual([]);
  });

  it("a mail reconnect of a connected account asks for the calendar too; granted without it, the calendar is refused and mail reconnects", async () => {
    const t = await setup();
    await t.client.call("calendar.connect", { accountId: t.account.id });
    t.grant(MAIL);
    t.refreshTo("mail-again");
    await t.client.call("accounts.reconnect", { id: t.account.id });
    expect(t.connect.mock.calls.at(-1)![0]).toMatchObject({ calendar: true });
    expect(new TextDecoder().decode(await t.secret())).toContain("mail-again");
    expect((await t.client.call("calendar.state", {})).connections[0]).toMatchObject({ grant: "refused" });
    await t.client.call("accounts.reconnect", { id: t.account.id });
    expect(t.connect.mock.calls.at(-1)![0]).not.toHaveProperty("calendar");
  });
});

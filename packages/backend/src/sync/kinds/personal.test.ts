/**
 * Plan 348's settings kinds between two Macs on one Terno account, one on SQLite and one on IndexedDB (the web's), each a
 * real backend whose commands record and apply in remote mode, against the fake share server.
 */
import "fake-indexeddb/auto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PREFERENCES_COMPILER_VERSION } from "@terno/ai";
import { NO_PREFERENCES, SNIPPETS_MAX, type Snippet } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { IdbMailStore } from "@terno/idb";
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../../backend";
import { readGeneral, readSettings } from "../../settings";
import { importSnippets, listSnippets } from "../../snippets";
import { readPrefs } from "../../writing";
import { RecordsEngine } from "../engine";
import { FakeShare } from "../testing/fake-share";
import { ACCOUNT, access, shareKeys, yieldTurn } from "../testing/fixtures";
import { ShareTransport, TimeSync } from "../transport";
import { acctKey } from "./accounts";
import { DEVICE_ONLY, SYNCED_SETTINGS } from "./settings";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of cleanups.splice(0).reverse()) await c();
});

type Kind = "SQL" | "IndexedDB";
const ANA = "ana@example.com";
const WORK = "ana@work.example";

async function mac(share: FakeShare, keys: Awaited<ReturnType<typeof shareKeys>>, install: string, kind: Kind, o: { accounts?: string[]; now?: () => number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-personal-"));
  const platform = { uuid: () => crypto.randomUUID(), yield: () => new Promise<void>((r) => setImmediate(r)) };
  const store = kind === "IndexedDB" ? await IdbMailStore.open({ name: crypto.randomUUID(), factory: indexedDB, instantSearch: false, platform }) : undefined;
  const now = o.now ?? Date.now;
  const backend = new Backend({ dbPath: join(dir, "m.db"), store, platform: store ? platform : undefined, version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, now, log: () => {} });
  await backend.store.ready;
  await backend.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: `w-${install}`, origin: "renderer" });
  const client = new RpcClient(c);
  const events: string[] = [];
  client.on("settings", () => void events.push("settings"));
  const accounts = [];
  for (const email of o.accounts ?? [ANA]) accounts.push((await backend.store.accounts.create({ kind: "gmail", email, displayName: email.split("@")[0]!, color: "brown", now: 0 })).account);
  if (!share.verifyKey) {
    share.epoch = 1;
    share.verifyKey = keys.verifyKey;
  }
  share.devices.set(install, { addedAt: share.now(), seenAt: null });
  const time = new TimeSync();
  const acc = access(share, install);
  const engine = new RecordsEngine({
    acct: ACCOUNT,
    installId: install,
    epoch: share.epoch,
    keys,
    store: backend.store.syncRecords,
    registry: backend.syncKinds,
    time,
    transport: async () => new ShareTransport(acc, time, () => {}),
    heldAccounts: async () => (await backend.store.accounts.list()).map((a) => ({ kind: a.kind, email: a.email })),
    stopped: () => {},
    now,
    yieldTurn,
    log: () => {},
  });
  // the engine Devices would run while paired with "Sync settings" on
  vi.spyOn(backend.devices, "records").mockReturnValue(engine);
  cleanups.push(async () => {
    engine.stop();
    client.close();
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  /** what's queued, pushed */
  const flush = async () => {
    await engine.push();
    await vi.waitFor(async () => expect(await backend.store.syncRecords.outbox.count(ACCOUNT)).toBe(0));
  };
  return { backend, client, engine, accounts, events, flush, store: backend.store };
}

/** two Macs, both joined: A seeds the family, B's first join takes it */
async function pair(o: { a?: string[]; b?: string[] } = {}) {
  const share = new FakeShare();
  const keys = await shareKeys();
  const A = await mac(share, keys, "inst_aaaaaaaa", "SQL", { accounts: o.a });
  const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB", { accounts: o.b });
  await A.engine.pull();
  await B.engine.pull();
  return { share, keys, A, B };
}

describe("plan 348: the settings kinds between a SQLite Mac and an IndexedDB one", () => {
  it("the synced list is DEFAULT_SETTINGS less what stays on each device, and an export's settings are either", () => {
    expect(SYNCED_SETTINGS).toEqual(["accountCounts", "aiCategorize", "ask", "autoCategorize", "characterKeys", "darkTheme", "dated", "density", "design", "designFonts", "designPalettes", "firstScreen", "followups", "htmlMailAppearance", "keepInboxCount", "language", "layout", "lightTheme", "motionMs", "previewLines", "previousDarkTheme", "previousLightTheme", "replies", "sendSound", "spaces", "summaries", "theme", "tips", "today", "undoSend", "undoSendSeconds", "useSpaces"]);
    for (const name of ["remoteImages", "senderIcons", "errorReports", "syncWindowDays", "dockBadge", "notifications", "agents", "contactPhotos", "devAi"]) expect(DEVICE_ONLY).toContain(name);
  });

  it("a setting changed on one applies on the other through Settings' own command; a device-only one doesn't; both ways, the windows hear it", async () => {
    const { A, B } = await pair();
    await A.client.call("settings.update", { theme: "dark", density: "compact", remoteImages: "always", language: "es" });
    await A.flush();
    await B.engine.pull();
    const b = await readSettings(B.store);
    expect([b.theme, b.density, b.language]).toEqual(["dark", "compact", "es"]);
    // remote images is this Mac's own (a network use with its own setting)
    expect(b.remoteImages).toBe("ask");
    await vi.waitFor(() => expect(B.events).toContain("settings"));
    await B.client.call("settings.update", { layout: "list" });
    await B.flush();
    await A.engine.pull();
    expect((await readSettings(A.store)).layout).toBe("list");
    // nothing applied from another device was pushed back
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
  });

  it("a switch carries the moment it went on: turned on at 10:00 on A and pulled the next day on B, both read from 10:00", async () => {
    let clock = new Date(2026, 11, 7, 10).getTime();
    const share = new FakeShare();
    share.now = () => clock;
    const keys = await shareKeys();
    const A = await mac(share, keys, "inst_aaaaaaaa", "SQL", { now: () => clock });
    const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB", { now: () => clock });
    await A.engine.pull();
    await B.engine.pull();
    await A.client.call("settings.update", { summaries: { enabled: false } });
    await A.client.call("settings.update", { summaries: { enabled: true } });
    const on = clock;
    await A.flush();
    clock += 86_400_000;
    await B.engine.pull();
    expect((await readSettings(B.store)).summaries).toEqual({ enabled: true, enabledAt: on });
  });

  it("a setting this build doesn't know is kept and passed on; an invalid value is ignored and the rest of the page applies", async () => {
    const { A, B } = await pair();
    await A.engine.writeLocal("set", "aFutureSetting", { value: { x: 1 } });
    await A.engine.writeLocal("set", "density", { value: "enormous" });
    await A.engine.writeLocal("set", "theme", { value: "dark" });
    await A.flush();
    await B.engine.pull();
    expect((await readSettings(B.store)).theme).toBe("dark");
    expect((await readSettings(B.store)).density).toBe("comfortable");
    expect(JSON.parse((await B.store.syncRecords.get(ACCOUNT, "set", "aFutureSetting"))!.value)).toEqual({ x: 1 });
    // B's own change of another setting never erases it
    await B.client.call("settings.update", { density: "compact" });
    expect(await B.store.syncRecords.get(ACCOUNT, "set", "aFutureSetting")).not.toBeNull();
  });

  it("a custom theme and the choice naming it, in either order; a theme deleted on one device goes on the other", async () => {
    const { A, B } = await pair();
    const ocean = { id: "ocean", name: "Ocean", mode: "light" as const, extends: "github-light" as const, tokens: { primary: "#0055aa" } };
    // the choice first (its own push), the theme after: the choice is kept and falls back on read until the theme comes
    await A.engine.writeLocal("set", "lightTheme", { value: "custom:ocean" });
    await A.flush();
    await B.engine.pull();
    expect((await readGeneral(B.store)).lightTheme).toBe("custom:ocean");
    expect((await readSettings(B.store)).lightTheme).toBe("design");
    await A.client.call("settings.update", { customThemes: [ocean], lightTheme: "custom:ocean" });
    await A.flush();
    await B.engine.pull();
    expect((await readSettings(B.store)).lightTheme).toBe("custom:ocean");
    expect((await readSettings(B.store)).customThemes.map((t) => t.id)).toEqual(["ocean"]);
    // both in one page: the theme applies before the choice
    const sunset = { ...ocean, id: "sunset", name: "Sunset" };
    await B.client.call("settings.update", { customThemes: [ocean, sunset], lightTheme: "custom:sunset" });
    await B.flush();
    await A.engine.pull();
    expect((await readSettings(A.store)).lightTheme).toBe("custom:sunset");
    await A.client.call("settings.update", { customThemes: [sunset] });
    await A.flush();
    await B.engine.pull();
    expect((await readSettings(B.store)).customThemes.map((t) => t.id)).toEqual(["sunset"]);
  });

  it("Spaces by address: a space naming an account one Mac lacks shows the rest there, and an edit there keeps it", async () => {
    const { A, B } = await pair({ a: [ANA, WORK], b: [ANA] });
    await A.client.call("settings.update", { useSpaces: true });
    const made = await A.client.call("spaces.edit", { edit: { kind: "create", name: "All of me", accounts: A.accounts.map((a) => a.id) } });
    await A.flush();
    await B.engine.pull();
    const onB = await B.client.call("spaces.list", {});
    expect(onB.spaces).toEqual([{ id: made.space!.id, name: "All of me", accounts: [B.accounts[0]!.id] }]);
    await B.client.call("spaces.edit", { edit: { kind: "rename", id: made.space!.id, name: "Me" } });
    await B.flush();
    await A.engine.pull();
    expect((await A.client.call("spaces.list", {})).spaces).toEqual([{ id: made.space!.id, name: "Me", accounts: A.accounts.map((a) => a.id) }]);
  });

  it("favourites per account; account settings by address, kept for an account a Mac doesn't hold and applied when it's added; removal pushes nothing", async () => {
    const { A, B } = await pair({ a: [ANA, WORK], b: [ANA] });
    await A.client.call("folders.favorite", { accountId: A.accounts[0]!.id, folder: null, view: "archive", on: true });
    await A.client.call("accounts.update", { id: A.accounts[0]!.id, signature: "Ana", followups: false });
    await A.client.call("accounts.update", { id: A.accounts[1]!.id, displayName: "Work" });
    await A.flush();
    await B.engine.pull();
    expect((await readSettings(B.store)).favoriteFolders).toEqual([{ accountId: B.accounts[0]!.id, folder: null, view: "archive" }]);
    const ana = (await B.store.accounts.get(B.accounts[0]!.id))!;
    expect([ana.signature, ana.followups]).toEqual(["Ana", false]);
    expect(JSON.parse((await B.store.syncRecords.get(ACCOUNT, "acct", acctKey(WORK, "displayName")))!.value)).toBe("Work");
    // the work account added on B: it takes what A set for that address
    const { account: work } = await B.store.accounts.create({ kind: "imap", email: WORK, displayName: "work", color: "brown", now: 0 });
    await B.backend.personal.accountAdded(work);
    expect((await B.store.accounts.get(work.id))!.displayName).toBe("Work");
    // removing the work account on A changes nothing elsewhere
    await A.client.call("accounts.remove", { id: A.accounts[1]!.id });
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
  });

  it("writing preferences: the general ones, and an account's among its settings", async () => {
    const { A, B } = await pair();
    await A.client.call("writing.prefs.set", { global: { instructions: "Short." }, account: { accountId: A.accounts[0]!.id, prefs: { instructions: "Sign as Ana." } } });
    await A.flush();
    await B.engine.pull();
    const prefs = await readPrefs(B.store);
    expect(prefs.global.instructions).toBe("Short.");
    expect(prefs.accounts[String(B.accounts[0]!.id)]).toEqual({ instructions: "Sign as Ana." });
  });

  it("snippets: saved on one, there on the other; a deletion arrives as a tombstone", async () => {
    const { A, B } = await pair();
    const fields = { name: "Intro", bodyHtml: "<p>Hi</p>", bodyText: "Hi", subject: "", to: "", cc: "", bcc: "" };
    const saved = await A.client.call("snippets.save", { ...fields, id: "s_aaaaaaaaaaaa", base: null });
    await A.flush();
    await B.engine.pull();
    expect(await listSnippets(B.store)).toEqual([saved]);
    await A.client.call("snippets.delete", { id: saved.id });
    await A.flush();
    await B.engine.pull();
    expect(await listSnippets(B.store)).toEqual([]);
    expect((await B.store.syncRecords.get(ACCOUNT, "snippet", saved.id))!.deleted).toBe(true);
  });

  it("the words apply with their rules and no AI call; only a newer compiler here compiles again (once) and pushes", async () => {
    const { A, B } = await pair();
    const compile = vi.fn(async () => ({ rules: [{ effect: "hide", said: "newsletters", understood: "Hide newsletters", about: "newsletters" }], notes: [] }));
    const forTask = vi.spyOn(B.backend.aiService, "forTask").mockResolvedValue({ compilePreferences: compile, providerId: "fake", model: "m" } as never);
    vi.spyOn(A.backend.aiService, "forTask").mockResolvedValue({ compilePreferences: compile, providerId: "fake", model: "m" } as never);
    const words = (version: number) => ({ ...NO_PREFERENCES, revision: undefined, text: "hide newsletters", rules: [{ id: "r1", key: "k1", said: "newsletters", effect: "hide", about: "newsletters", understood: "Hide newsletters" }], notes: [], compiledWith: { version, provider: "x", model: "y" }, savedAt: 1, language: "en" });
    await A.engine.writeLocal("words", "words", { value: words(PREFERENCES_COMPILER_VERSION) });
    await A.flush();
    await B.engine.pull();
    expect((await B.store.whatMatters.preferences.get()).rules.map((r) => r.key)).toEqual(["k1"]);
    expect(forTask).not.toHaveBeenCalled();
    // a newer compiler's rules this build reads: applied, no call, nothing pushed
    await A.engine.writeLocal("words", "words", { value: { ...words(PREFERENCES_COMPILER_VERSION + 1), text: "hide newsletters please" } });
    await A.flush();
    await B.engine.pull();
    expect((await B.store.whatMatters.preferences.get()).text).toBe("hide newsletters please");
    expect(forTask).not.toHaveBeenCalled();
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    // an older compiler's: compiled again here, once, and pushed
    await B.client.call("settings.update", { ai: { provider: "fake" } });
    await A.engine.writeLocal("words", "words", { value: { ...words(PREFERENCES_COMPILER_VERSION - 1), text: "hide the newsletters" } });
    await A.flush();
    await B.engine.pull();
    await vi.waitFor(() => expect(compile).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () => expect((await B.store.whatMatters.preferences.get()).compiledWith?.version).toBe(PREFERENCES_COMPILER_VERSION));
    await B.flush();
    await A.engine.pull();
    expect((await A.store.whatMatters.preferences.get()).compiledWith?.version).toBe(PREFERENCES_COMPILER_VERSION);
    expect(compile).toHaveBeenCalledTimes(1);
  });
});

describe("plan 348 §3, §5: the first join", () => {
  it("the account's values win, this Mac's explicit extras are pushed and its defaults never; an AI switch's off here wins; the snapshot is kept", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await mac(share, keys, "inst_aaaaaaaa", "SQL");
    await A.client.call("settings.update", { theme: "dark", density: "compact" });
    await A.engine.pull();
    const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB");
    await B.client.call("settings.update", { theme: "light", tips: false, dated: { enabled: false } });
    const pushes = () => share.calls.filter((c) => c.route === "records/push").length;
    const before = pushes();
    await B.engine.pull();
    const b = await readSettings(B.store);
    // the account's
    expect([b.theme, b.density]).toEqual(["dark", "compact"]);
    // B's explicit extra and its tightened switch go up; its defaults don't
    expect([b.tips, b.dated.enabled]).toEqual([false, false]);
    await B.flush();
    expect(pushes()).toBeGreaterThan(before);
    await A.engine.pull();
    const a = await readSettings(A.store);
    expect([a.tips, a.dated.enabled, a.theme]).toEqual([false, false, "dark"]);
    expect(await A.store.syncRecords.get(ACCOUNT, "set", "layout")).toBeNull();
    expect(B.engine.restoreUntil()).not.toBeNull();
  });

  it("a snippet union past the limit keeps the newest and says how many of this Mac's weren't added", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await mac(share, keys, "inst_aaaaaaaa", "SQL");
    const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB");
    const fields = { bodyHtml: "<p>x</p>", bodyText: "x", subject: "", to: "", cc: "", bcc: "" };
    const make = (p: string, i: number, at: number): Snippet => ({ ...fields, name: `${p}${i}`, id: `s_${p}${String(i).padStart(10, "0")}`, createdAt: at, updatedAt: at });
    await importSnippets(A.store, Array.from({ length: SNIPPETS_MAX - 5 }, (_, i) => make("a", i, 1_000 + i)));
    await importSnippets(B.store, Array.from({ length: 12 }, (_, i) => make("b", i, 5_000 + i)));
    await A.engine.pull();
    await B.engine.pull();
    const list = await listSnippets(B.store);
    expect(list).toHaveLength(SNIPPETS_MAX);
    // B's 5 newest made it, its 7 oldest didn't
    expect(list.filter((s) => s.id.startsWith("s_b")).map((s) => s.updatedAt).sort()).toEqual([5_007, 5_008, 5_009, 5_010, 5_011]);
    expect(B.engine.notAdded()).toEqual([{ kind: "snippet", count: 7 }]);
    await B.flush();
    await A.engine.pull();
    expect(await listSnippets(A.store)).toHaveLength(SNIPPETS_MAX);
  });
});

/**
 * Plan 348's settings kinds between two Macs on one Terno account, one on SQLite and one on IndexedDB (the web's), each a
 * real backend whose commands record and apply in remote mode, against the fake share server.
 */
import "fake-indexeddb/auto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PREFERENCES_COMPILER_VERSION } from "@terno/ai";
import { bytesBase64, NO_PREFERENCES, signatureImageCid, SNIPPETS_MAX, type Snippet } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { IdbMailStore } from "@terno/idb";
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../../backend";
import { followFavoriteFolders, readGeneral, readSettings, setFavoriteFolder } from "../../settings";
import { importSnippets, listSnippets } from "../../snippets";
import { readPrefs } from "../../writing";
import { RecordsEngine } from "../engine";
import { FakeShare } from "../testing/fake-share";
import { ACCOUNT, access, shareKeys, yieldTurn } from "../testing/fixtures";
import { ShareTransport, TimeSync } from "../transport";
import { acctKey } from "./accounts";
import { partKey, SIG_IMAGE_KIND, SIGNATURE_KIND } from "./signatures";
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
    expect(SYNCED_SETTINGS).toEqual(["accountCounts", "aiCategorize", "ask", "autoCategorize", "characterKeys", "darkTheme", "dated", "density", "design", "designFonts", "designPalettes", "firstScreen", "followups", "hideAi", "htmlMailAppearance", "keepInboxCount", "language", "layout", "lightTheme", "motionMs", "peoplePinned", "previewLines", "previousDarkTheme", "previousLightTheme", "replies", "sendSound", "spaces", "summaries", "theme", "tips", "today", "uiSounds", "undoSend", "undoSendSeconds", "useSpaces"]);
    for (const name of ["remoteImages", "senderIcons", "errorReports", "syncWindowDays", "dockBadge", "notifications", "agents", "contactPhotos", "devAi", "phoneMailPush", "phonePreviewLines", "phoneSenderLine", "phoneListCards", "phoneFunMode", "phoneSwipeRight", "phoneSwipeLeft"]) expect(DEVICE_ONLY).toContain(name);
  });

  it("a setting changed on one applies on the other through Settings' own command; a device-only one doesn't; both ways, the windows hear it", async () => {
    const { A, B } = await pair();
    // plan 423: B's own choice, not the default, so a reset would show (Codex's code review, 3)
    await B.client.call("settings.update", { phonePreviewLines: 0, phoneSenderLine: "below", phoneListCards: true, phoneFunMode: true, phoneSwipeLeft: "star" });
    await A.client.call("settings.update", { theme: "dark", density: "compact", remoteImages: "always", language: "es", previewLines: 0, phonePreviewLines: 1, phoneSenderLine: "above" });
    await A.flush();
    await B.engine.pull();
    const b = await readSettings(B.store);
    expect([b.theme, b.density, b.language, b.previewLines]).toEqual(["dark", "compact", "es", 0]);
    // remote images is this Mac's own (a network use with its own setting); plan 423: so are the phone's preview lines
    expect(b.remoteImages).toBe("ask");
    expect(b.phonePreviewLines).toBe(0);
    // plan 427: and its sender line
    expect(b.phoneSenderLine).toBe("below");
    // plan 454: and its cards
    expect(b.phoneListCards).toBe(true);
    // plan 530: and its Fun mode
    expect(b.phoneFunMode).toBe(true);
    // plan 455: and its swipes
    expect(b.phoneSwipeLeft).toBe("star");
    await vi.waitFor(() => expect(B.events).toContain("settings"));
    await B.client.call("settings.update", { layout: "list" });
    await B.flush();
    await A.engine.pull();
    expect((await readSettings(A.store)).layout).toBe("list");
    // plan 454: B's cards, on since before its flush, never reached A (Codex's critique, 9)
    expect((await readSettings(A.store)).phoneListCards).toBe(false);
    expect((await readSettings(A.store)).phoneFunMode).toBe(false);
    // plan 455: nor its swipe left
    expect((await readSettings(A.store)).phoneSwipeLeft).toBe("archive");
    // nothing applied from another device was pushed back
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
  });

  it("plan 456: a person pinned on one is pinned on the other (by address), and unpinned the same way", async () => {
    const { A, B } = await pair();
    await A.client.call("people.pin", { email: "ana@people.test", name: "Ana", on: true });
    await A.client.call("people.pin", { email: "bob@people.test", name: "Bob", on: true });
    await A.flush();
    await B.engine.pull();
    expect((await readSettings(B.store)).peoplePinned).toEqual([{ email: "bob@people.test", name: "Bob" }, { email: "ana@people.test", name: "Ana" }]);
    await B.client.call("people.pin", { email: "Ana@People.test", name: "", on: false });
    await B.flush();
    await A.engine.pull();
    expect((await readSettings(A.store)).peoplePinned).toEqual([{ email: "bob@people.test", name: "Bob" }]);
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
    // both accounts use it; Ana's replies take none
    const sig = await A.client.call("signatures.save", { id: "g_anasignature", base: null, name: "Ana", html: "<div>Ana</div>", text: "Ana" });
    for (const a of A.accounts) await A.client.call("signatures.use", { id: sig.id, accountId: a.id });
    await A.client.call("accounts.update", { id: A.accounts[0]!.id, signatureReply: null, followups: false });
    await A.client.call("accounts.update", { id: A.accounts[1]!.id, displayName: "Work" });
    await A.flush();
    await B.engine.pull();
    expect((await readSettings(B.store)).favoriteFolders).toEqual([{ accountId: B.accounts[0]!.id, folder: null, view: "archive" }]);
    const ana = (await B.store.accounts.get(B.accounts[0]!.id))!;
    expect([ana.signatureNew, ana.signatureReply, ana.followups]).toEqual([sig.id, null, false]);
    expect(JSON.parse((await B.store.syncRecords.get(ACCOUNT, "acct", acctKey(WORK, "displayName")))!.value)).toBe("Work");
    // the work account added on B: it takes what A set for that address
    const { account: work } = await B.store.accounts.create({ kind: "imap", email: WORK, displayName: "work", color: "brown", now: 0 });
    await B.backend.personal.accountAdded(work);
    expect((await B.store.accounts.get(work.id))!).toMatchObject({ displayName: "Work", signatureNew: sig.id, signatureReply: sig.id });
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

  it("signatures (plan 351): one with a picture arrives whole, the picture in parts; a deletion clears the defaults on both and leaves the picture; a forged picture is never kept", async () => {
    const { A, B } = await pair();
    // a 150 KB "PNG" (the store checks its first bytes): three parts
    const bytes = new Uint8Array(150_000).map((_, i) => (i * 7919) % 251);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const { hash } = await A.client.call("signatures.putImage", { dataBase64: bytesBase64(bytes) });
    const sig = await A.client.call("signatures.save", { id: "g_anasignature", base: null, name: "Ana", html: `<div>Ana</div><img src="cid:${signatureImageCid(hash)}">`, text: "Ana" });
    await A.flush();
    expect((await A.store.syncRecords.listByKind(ACCOUNT, SIG_IMAGE_KIND, null, 10)).map((r) => r.key)).toEqual([partKey(hash, 0), partKey(hash, 1), partKey(hash, 2)]);
    await B.engine.pull();
    expect(await B.backend.signatures.list()).toEqual([sig]);
    expect(await B.backend.signatures.image(hash)).toEqual(await A.backend.signatures.image(hash));
    expect((await B.store.accounts.get(B.accounts[0]!.id))!).toMatchObject({ signatureNew: sig.id, signatureReply: sig.id });
    // another save of it sends the signature again, never its picture
    await A.client.call("signatures.save", { id: sig.id, base: sig.updatedAt, name: "Ana B", html: sig.html, text: sig.text });
    expect((await A.store.syncRecords.outbox.next(ACCOUNT, 10)).map((e) => e.kind)).toEqual([SIGNATURE_KIND]);
    await A.flush();
    await A.client.call("signatures.delete", { id: sig.id });
    await A.flush();
    await B.engine.pull();
    expect(await B.backend.signatures.list()).toEqual([]);
    expect((await B.store.accounts.get(B.accounts[0]!.id))!).toMatchObject({ signatureNew: null, signatureReply: null });
    expect(await B.backend.signatures.image(hash)).not.toBeNull();
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    // a picture whose bytes aren't its hash's
    const forged = "0".repeat(32);
    await A.engine.writeLocal(SIG_IMAGE_KIND, partKey(forged, 0), { value: { mime: "image/png", n: 1, data: bytesBase64(bytes.subarray(0, 1_000)) } });
    await A.flush();
    await B.engine.pull();
    expect(await B.backend.signatures.image(forged)).toBeNull();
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

  it("plan 505: AI hidden on either side stays hidden on both; what AI is set to stays each one's saved value", async () => {
    for (const hiddenOn of ["A", "B"] as const) {
      const share = new FakeShare();
      const keys = await shareKeys();
      const A = await mac(share, keys, "inst_aaaaaaaa", "SQL");
      const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB");
      await A.client.call("settings.update", { summaries: { enabled: true } });
      await (hiddenOn === "A" ? A : B).client.call("settings.update", { hideAi: true });
      await A.engine.pull();
      await B.engine.pull();
      expect((await readSettings(B.store)).hideAi, `hidden on ${hiddenOn}`).toBe(true);
      await B.flush();
      await A.engine.pull();
      expect((await readSettings(A.store)).hideAi, `hidden on ${hiddenOn}`).toBe(true);
      // the features' reading as off is never sent as the user's own choice
      expect((await readGeneral(B.store)).summaries.enabled).toBe(true);
      // shown again on one, on the other too
      await B.client.call("settings.update", { hideAi: false });
      await B.flush();
      await A.engine.pull();
      expect((await readSettings(A.store)).ai.hidden).toBeUndefined();
      expect((await readSettings(A.store)).summaries.enabled).toBe(true);
    }
  });

  it("plan 505: hidden on the Mac that joins wins over a \"shown\" the account says outright", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await mac(share, keys, "inst_aaaaaaaa", "SQL");
    await A.engine.pull();
    await A.client.call("settings.update", { hideAi: true });
    await A.flush();
    await A.client.call("settings.update", { hideAi: false });
    await A.flush();
    expect(JSON.parse((await A.store.syncRecords.get(ACCOUNT, "set", "hideAi"))!.value!)).toBe(false);
    const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB");
    await B.client.call("settings.update", { hideAi: true });
    await B.engine.pull();
    expect((await readSettings(B.store)).hideAi).toBe(true);
    await B.flush();
    await A.engine.pull();
    expect((await readSettings(A.store)).hideAi).toBe(true);
  });

  it("a snippet union past the limit keeps the newest and says how many of this Mac's weren't added", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await mac(share, keys, "inst_aaaaaaaa", "SQL");
    const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB");
    const fields = { bodyHtml: "<p>x</p>", bodyText: "x", subject: "", to: "", cc: "", bcc: "" };
    const make = (p: string, i: number, at: number): Snippet => ({ ...fields, name: `${p}${i}`, id: `s_${p}${String(i).padStart(10, "0")}`, createdAt: at, updatedAt: at });
    await importSnippets(A.store, Array.from({ length: SNIPPETS_MAX - 5 }, (_, i) => make("a", i, 5_000 + i)));
    await importSnippets(B.store, Array.from({ length: 12 }, (_, i) => make("b", i, 1_000 + i)));
    await A.engine.pull();
    await B.engine.pull();
    const list = await listSnippets(B.store);
    expect(list).toHaveLength(SNIPPETS_MAX);
    // the union's newest 200: B's 5 newest made it, its 7 oldest didn't
    expect(list.filter((s) => s.id.startsWith("s_b")).map((s) => s.updatedAt).sort()).toEqual([1_007, 1_008, 1_009, 1_010, 1_011]);
    expect(B.engine.notAdded()).toEqual([{ kind: "snippet", count: 7 }]);
    await B.flush();
    await A.engine.pull();
    expect((await listSnippets(A.store)).map((s) => s.id).sort()).toEqual(list.map((s) => s.id).sort());
  });
});

describe("plan 348's code review: the settings kinds", () => {
  const fields = { bodyHtml: "<p>x</p>", bodyText: "x", subject: "", to: "", cc: "", bcc: "" };
  const theme = (id: string) => ({ id, name: id, mode: "light" as const, extends: "github-light" as const, tokens: { primary: "#0055aa" } });

  it("A1, G4: a first join never takes the account's writing permissions over this Mac's off; the learner never hears an on", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await mac(share, keys, "inst_aaaaaaaa", "SQL");
    await A.client.call("writing.prefs.set", { global: { instructions: "Short.", useSentMail: true }, account: { accountId: A.accounts[0]!.id, prefs: { instructions: "Sign as Ana.", prepareReplies: true } } });
    await A.engine.pull();
    const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB");
    await B.client.call("writing.prefs.set", { global: { useSentMail: false }, account: { accountId: B.accounts[0]!.id, prefs: { prepareReplies: false } } });
    const heard = vi.spyOn(B.backend.writing.learner, "prefsChanged");
    await B.engine.pull();
    const b = await readPrefs(B.store);
    expect(b.global).toEqual({ enabled: true, instructions: "Short.", useSentMail: false });
    expect(b.accounts[String(B.accounts[0]!.id)]).toEqual({ instructions: "Sign as Ana.", prepareReplies: false });
    for (const [, after] of heard.mock.calls) expect(after.global.useSentMail).toBe(false);
    await B.flush();
    await A.engine.pull();
    const a = await readPrefs(A.store);
    expect(a.global.useSentMail).toBe(false);
    expect(a.accounts[String(A.accounts[0]!.id)]?.prepareReplies).toBe(false);
  });

  it("A3, G5: What matters' morning notice stays each Mac's own; the digest and its time travel", async () => {
    const { A, B } = await pair();
    await A.client.call("settings.update", { today: { notify: true, digest: true, prepareAt: "07:00" } });
    await A.flush();
    await B.engine.pull();
    expect((await readSettings(B.store)).today).toMatchObject({ notify: false, digest: true, prepareAt: "07:00" });
    expect(JSON.parse((await A.store.syncRecords.get(ACCOUNT, "set", "today"))!.value)).not.toHaveProperty("notify");
    // the notice turned on here records nothing
    await B.client.call("settings.update", { today: { notify: true } });
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    expect((await readSettings(B.store)).today.notify).toBe(true);
  });

  it("A13: words that don't read are ignored and logged; the rest of the page applies and the pull goes on", async () => {
    const { A, B } = await pair();
    await A.engine.writeLocal("words", "words", { value: { text: 5 } });
    await A.engine.writeLocal("set", "theme", { value: "dark" });
    await A.flush();
    await B.engine.pull();
    expect((await readSettings(B.store)).theme).toBe("dark");
    await A.client.call("settings.update", { density: "compact" });
    await A.flush();
    await B.engine.pull();
    expect((await readSettings(B.store)).density).toBe("compact");
  });

  it("G14: a pulled page of settings is a write per slice and one event to the windows", async () => {
    const { A, B } = await pair();
    await A.client.call("settings.update", { theme: "dark" });
    await A.client.call("settings.update", { density: "compact" });
    await A.client.call("settings.update", { layout: "list" });
    await A.client.call("settings.update", { customThemes: [theme("ocean")], lightTheme: "custom:ocean" });
    await A.flush();
    const write = vi.spyOn(B.backend.settingsCommands, "applySynced");
    B.events.length = 0;
    await B.engine.pull();
    // a write per slice (a page this small takes one or two), never one per record
    expect(write.mock.calls.length).toBeLessThanOrEqual(2);
    await vi.waitFor(() => expect(B.events).toEqual(["settings"]));
    const b = await readSettings(B.store);
    expect([b.theme, b.density, b.layout, b.lightTheme]).toEqual(["dark", "compact", "list", "custom:ocean"]);
  });

  it("A5: two Macs that each add a different 200th snippet keep the same 200: the newest, on both", async () => {
    const { A, B } = await pair();
    await importSnippets(A.store, Array.from({ length: SNIPPETS_MAX - 1 }, (_, i): Snippet => ({ ...fields, name: `a${i}`, id: `s_a${String(i).padStart(10, "0")}`, createdAt: 1_000 + i, updatedAt: 1_000 + i })));
    // imported: recorded one by one through the engine's own upload
    for (const s of await listSnippets(A.store)) await A.engine.writeLocal("snippet", s.id, { value: s });
    await A.flush();
    await B.engine.pull();
    expect(await listSnippets(B.store)).toHaveLength(SNIPPETS_MAX - 1);
    await A.client.call("snippets.save", { ...fields, name: "from A", id: "s_xaaaaaaaaaa", base: null });
    await B.client.call("snippets.save", { ...fields, name: "from B", id: "s_xbbbbbbbbbb", base: null });
    await A.flush();
    await B.flush();
    await A.engine.pull();
    await B.engine.pull();
    const [a, b] = [(await listSnippets(A.store)).map((s) => s.id).sort(), (await listSnippets(B.store)).map((s) => s.id).sort()];
    expect(a).toHaveLength(SNIPPETS_MAX);
    expect(a).toEqual(b);
    expect(a).toEqual(expect.arrayContaining(["s_xaaaaaaaaaa", "s_xbbbbbbbbbb"]));
    // the oldest of the 201 is the one neither keeps (it stays in the mirror for when there's room)
    expect(a).not.toContain("s_a0000000000");
    await A.client.call("snippets.delete", { id: "s_xaaaaaaaaaa" });
    await A.flush();
    await B.engine.pull();
    expect(await listSnippets(B.store)).toHaveLength(SNIPPETS_MAX);
    expect((await listSnippets(B.store)).map((s) => s.id)).toContain("s_a0000000000");
  });

  it("A5: a theme a newer build changed in a way this one can't read leaves this Mac's copy as it was (the settle never takes it off)", async () => {
    const { A, B } = await pair();
    await A.client.call("settings.update", { customThemes: [theme("ocean")] });
    await A.flush();
    await B.engine.pull();
    await A.engine.writeLocal("theme", "ocean", { value: { ...theme("ocean"), tokens: { primary: "#0055aa", "a-newer-token": "#000000" } } });
    await A.flush();
    await B.engine.pull();
    expect((await readSettings(B.store)).customThemes).toEqual([theme("ocean")]);
  });

  it("A6: a joiner with 20 custom themes still joins: the account's are kept, its own fit beside them, the rest are said", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await mac(share, keys, "inst_aaaaaaaa", "SQL");
    await A.client.call("settings.update", { customThemes: [theme("ocean")] });
    await A.engine.pull();
    const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB");
    await B.client.call("settings.update", { customThemes: Array.from({ length: 20 }, (_, i) => theme(`mine-${String(i).padStart(2, "0")}`)) });
    await B.engine.pull();
    expect(B.engine.joined("settings")).toBe(true);
    const b = (await readSettings(B.store)).customThemes.map((t) => t.id);
    expect(b).toHaveLength(20);
    expect(b).toContain("ocean");
    // its first-made one didn't fit
    expect(b).not.toContain("mine-00");
    expect(B.engine.notAdded()).toEqual([{ kind: "theme", count: 1 }]);
    await B.flush();
    await A.engine.pull();
    expect((await readSettings(A.store)).customThemes.map((t) => t.id).sort()).toEqual([...b].sort());
  });

  it("G6: favourites past the 50 across accounts keep the newest list whole on every Mac, whatever accounts it holds", async () => {
    const { A, B } = await pair({ a: [ANA, WORK], b: [ANA] });
    const [ana, work] = A.accounts;
    for (let i = 0; i < 25; i++) await setFavoriteFolder(A.store, { accountId: work!.id, folder: `w${i}`, view: null }, true, () => true, A.backend.personal.writes);
    for (let i = 0; i < 25; i++) await setFavoriteFolder(A.store, { accountId: ana!.id, folder: `a${i}`, view: null }, true, () => true, A.backend.personal.writes);
    await A.flush();
    await B.engine.pull();
    // B holds only Ana's account: one more there (26 here, under its 50)
    await setFavoriteFolder(B.store, { accountId: B.accounts[0]!.id, folder: "a25", view: null }, true, () => true, B.backend.personal.writes);
    await B.flush();
    await A.engine.pull();
    const a = (await readSettings(A.store)).favoriteFolders;
    expect(a).toHaveLength(50);
    // Ana's newest list whole, Work's oldest favourite the one left out
    expect(a.filter((f) => f.accountId === ana!.id).map((f) => f.folder)).toContain("a25");
    expect(a.filter((f) => f.accountId === ana!.id)).toHaveLength(26);
    expect(a.filter((f) => f.accountId === work!.id).map((f) => f.folder)).not.toContain("w0");
  });

  it("A12, G12: a mail account added after pairing gives the account its name where none was set, and answers as it is after", async () => {
    const { A, B } = await pair();
    const { account: mine } = await B.store.accounts.create({ kind: "imap", email: WORK, displayName: "Mine", color: "rose", now: 0 });
    expect((await B.backend.personal.accountAdded(mine)).displayName).toBe("Mine");
    await B.flush();
    await A.engine.pull();
    const { account: theirs } = await A.store.accounts.create({ kind: "imap", email: WORK, displayName: "work", color: "brown", now: 0 });
    const added = await A.backend.personal.accountAdded(theirs);
    expect([added.displayName, added.color]).toEqual(["Mine", "rose"]);
  });

  it("A14: a folder renamed here moves its favourite in the account's record too", async () => {
    const { A, B } = await pair();
    const id = A.accounts[0]!.id;
    await setFavoriteFolder(A.store, { accountId: id, folder: "Projects", view: null }, true, () => true, A.backend.personal.writes);
    await followFavoriteFolders(A.store, id, { renamed: [{ from: "Projects", to: "Work/Projects" }] }, A.backend.personal.writes);
    await A.flush();
    await B.engine.pull();
    expect((await readSettings(B.store)).favoriteFolders).toEqual([{ accountId: B.accounts[0]!.id, folder: "Work/Projects", view: null }]);
  });

  it("G3: a restore takes off a snippet and a theme the account had that this Mac hadn't, here and for the account", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await mac(share, keys, "inst_aaaaaaaa", "SQL");
    const saved = await A.client.call("snippets.save", { ...fields, name: "Theirs", id: "s_aaaaaaaaaaaa", base: null });
    await A.client.call("settings.update", { customThemes: [theme("ocean")], theme: "dark" });
    await A.engine.pull();
    const B = await mac(share, keys, "inst_bbbbbbbb", "IndexedDB");
    await B.engine.pull();
    expect((await listSnippets(B.store)).map((s) => s.id)).toEqual([saved.id]);
    await B.backend.devices.records()!.restoreOwn();
    expect(await listSnippets(B.store)).toEqual([]);
    const b = await readSettings(B.store);
    expect([b.customThemes, b.theme]).toEqual([[], "system"]);
    await B.flush();
    await A.engine.pull();
    expect(await listSnippets(A.store)).toEqual([]);
    expect((await readSettings(A.store)).customThemes).toEqual([]);
  });
});

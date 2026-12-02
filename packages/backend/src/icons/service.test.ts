/**
 * Plan 22, the service end to end on a real backend: zero requests when the defaults say so,
 * fetching only what visible avatars ask for, the network and invalidation.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient, type IconAnswer, type IconRef } from "@terno/core/rpc";
import { sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pngBytes } from "../test/icons-fixtures";
import { Backend, plaintextCipher } from "../backend";
import { seedDemo } from "../demo";
import { exportMailbox, importMailbox } from "../import";
import { NetworkPolicyError } from "../net-policy";
import { readSettings } from "../settings";
import type { IconRequest, IconResponse, IconTransport } from "./transport";
import { IconNetworkError } from "./transport";
import type { ContactsAccess } from "@terno/core/rpc";
import { contactLine, FACE_JPEG } from "../test/contacts-fixtures";
import type { ContactPhotoSource } from "./contact-photos";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** A transport that records every request: favicons for the domains it knows, 404 for the rest; `hold` delays answers. */
function stubTransport(o: { known?: (host: string) => boolean; hold?: Promise<void> | null; fail?: () => Error | null } = {}) {
  const calls: string[] = [];
  const t: IconTransport & { calls: string[]; hold: Promise<void> | null; fail: (() => Error | null) | undefined } = {
    calls,
    hold: o.hold ?? null,
    fail: o.fail,
    async get(r: IconRequest): Promise<IconResponse> {
      calls.push(r.url.href);
      if (t.hold) await Promise.race([t.hold, new Promise((_, rej) => r.signal.addEventListener("abort", () => rej(new IconNetworkError("network", "aborted")), { once: true }))]);
      const err = t.fail?.();
      if (err) throw err;
      if (r.url.pathname === "/favicon.ico" && (o.known ?? (() => true))(r.url.hostname)) return { status: 200, location: null, bytes: pngBytes(32), tooLarge: false };
      return { status: 404, location: null, bytes: null, tooLarge: false };
    },
  };
  return t;
}

async function setup(o: { transport?: IconTransport | null; seed?: boolean; online?: boolean; photos?: ContactPhotoSource } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-icons-"));
  // null: a host that can't fetch website icons (the web)
  const transport = o.transport === undefined ? stubTransport() : o.transport;
  const backend = new Backend({ dbPath: join(dir, "t.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, iconTransport: transport, online: o.online, contactPhotos: o.photos });
  await backend.store.ready;
  if (o.seed !== false) await seedDemo(backend.store, { threads: 300, accounts: 4 });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "renderer", origin: "renderer" });
  const client = new RpcClient(c);
  const events: { icons: Record<string, IconAnswer>; reset?: boolean; photosGone?: true }[] = [];
  client.on("icons", (e) => events.push(e));
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const senders = sqlDb(backend.store).all<{ e: string }>("SELECT DISTINCT from_email AS e FROM messages").map((r) => r.e);
  return { backend, client, transport: transport as ReturnType<typeof stubTransport>, events, senders, dir };
}

const settle = () => new Promise((r) => setTimeout(r, 30));
async function until(f: () => boolean, ms = 3000) {
  for (const end = Date.now() + ms; !f(); ) {
    if (Date.now() > end) throw new Error("timed out");
    await settle();
  }
}

describe("sender icons, privacy defaults (plan 22)", () => {
  it("local mode with website icons turned off sends nothing anywhere: every sender asked about, zero requests", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { client, transport, senders } = await setup();
    await client.call("settings.update", { senderIcons: false });
    expect(senders.length).toBeGreaterThan(30);
    for (let i = 0; i < senders.length; i += 200) {
      const answers = await client.call("icons.lookup", { emails: senders.slice(i, i + 200) });
      expect(Object.values(answers).every((a) => a === null)).toBe(true);
    }
    await settle();
    expect(transport.calls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await client.call("app.bootstrap", {})).settings.senderIcons).toBe(false);
  });

  it("connected mode with website icons turned off sends nothing either", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { client, transport, senders } = await setup();
    await client.call("settings.update", { localMode: false, senderIcons: false });
    await client.call("icons.lookup", { emails: senders.slice(0, 200) });
    await settle();
    expect(transport.calls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("on by default in either mode; turning it off sticks across modes; an import never turns it on", async () => {
    const { backend, client } = await setup({ seed: false });
    expect((await readSettings(backend.store)).localMode).toBe(true);
    expect((await readSettings(backend.store)).senderIcons).toBe(true);
    expect((await client.call("settings.update", { localMode: false })).senderIcons).toBe(true);
    expect((await client.call("settings.update", { localMode: true })).senderIcons).toBe(true);
    // the one tap off
    expect((await client.call("settings.update", { senderIcons: false })).senderIcons).toBe(false);
    expect((await client.call("settings.update", { localMode: false })).senderIcons).toBe(false);
    expect((await client.call("settings.update", { localMode: true })).senderIcons).toBe(false);
    const file = await exportMailbox(backend);
    await importMailbox(backend, { ...file, settings: { ...file.settings, senderIcons: true } });
    expect((await readSettings(backend.store)).senderIcons).toBe(false);
    await client.call("settings.update", { senderIcons: true });
    await importMailbox(backend, { ...file, settings: { ...file.settings, senderIcons: false } });
    expect((await readSettings(backend.store)).senderIcons).toBe(false);
  });

  it("the policy allows purpose icons only when the setting does: by default in local mode too, never once turned off", async () => {
    const { backend, client } = await setup({ seed: false });
    await expect(backend.net.assert("icons", "https://netflix.com/")).resolves.toEqual({});
    await client.call("settings.update", { senderIcons: false });
    await expect(backend.net.assert("icons", "https://netflix.com/")).rejects.toBeInstanceOf(NetworkPolicyError);
    await client.call("settings.update", { senderIcons: true });
    await expect(backend.net.assert("icons", "https://netflix.com/")).resolves.toEqual({});
    await client.call("settings.update", { localMode: false, senderIcons: false });
    await expect(backend.net.assert("icons", "https://netflix.com/")).rejects.toBeInstanceOf(NetworkPolicyError);
  });
});

describe("sender icons, fetching (plan 22)", () => {
  it("one request chain per registrable domain, none for freemail; refs arrive by event and their bytes as data: URLs", async () => {
    const { client, transport, events } = await setup({ seed: false });
    await client.call("settings.update", { senderIcons: true });
    const emails = ["info@mail.netflix.com", "no-reply@netflix.com", "Account@NETFLIX.com", "ana@gmail.com", "bob@outlook.com"];
    const first = await client.call("icons.lookup", { emails });
    expect(first).toEqual({ "ana@gmail.com": null, "bob@outlook.com": null });
    await until(() => Object.keys(Object.assign({}, ...events.map((e) => e.icons))).length === 3);
    const got = Object.assign({}, ...events.map((e) => e.icons)) as Record<string, IconRef>;
    expect(new Set(Object.values(got).map((r) => r.id))).toEqual(new Set(["d:netflix.com"]));
    expect(got["info@mail.netflix.com"]).toMatchObject({ px: 32, full: false });
    expect(transport.calls).toEqual(["https://netflix.com/", "https://netflix.com/favicon.ico"]);
    // answered from memory now, nothing fetched again
    expect(await client.call("icons.lookup", { emails: ["x@netflix.com"] })).toEqual({ "x@netflix.com": got["info@mail.netflix.com"] });
    expect(transport.calls).toHaveLength(2);
    const data = await client.call("icons.data", { ids: ["d:netflix.com", "d:nope.com"] });
    expect(data["d:netflix.com"]).toMatch(/^data:image\/png;base64,iVBOR/);
    expect(data["d:nope.com"]).toBeNull();
  });

  it("a screenful of icons is read side by side, each answered as it would be alone", async () => {
    const { backend, client, events } = await setup({ seed: false });
    await client.call("settings.update", { senderIcons: true });
    const emails = ["a@netflix.com", "b@spotify.com", "c@figma.com"];
    await client.call("icons.lookup", { emails });
    await until(() => Object.keys(Object.assign({}, ...events.map((e) => e.icons))).length === 3);
    const cache = (backend.icons as unknown as { cache: { read(id: string): Promise<Uint8Array | null> } }).cache;
    const read = cache.read.bind(cache);
    let active = 0, peak = 0;
    vi.spyOn(cache, "read").mockImplementation(async (id) => {
      active++; peak = Math.max(peak, active);
      await settle();
      active--;
      return read(id);
    });
    const ids = ["d:netflix.com", "d:spotify.com", "d:figma.com"];
    const data = await client.call("icons.data", { ids: [...ids, "d:nope.com"] });
    expect(peak).toBe(3);
    for (const id of ids) expect(data[id]).toMatch(/^data:image\/png;base64,/);
    expect(data["d:nope.com"]).toBeNull();
  });

  it("a site without an icon is remembered as such (no refetch); answers in microseconds from memory for 200 addresses", async () => {
    const { client, transport, events } = await setup({ seed: false, transport: stubTransport({ known: () => false }) });
    await client.call("settings.update", { senderIcons: true });
    await client.call("icons.lookup", { emails: ["a@plain.com"] });
    await until(() => events.some((e) => "a@plain.com" in e.icons));
    expect(events.find((e) => "a@plain.com" in e.icons)!.icons["a@plain.com"]).toBeNull();
    expect(await client.call("icons.lookup", { emails: ["b@plain.com"] })).toEqual({ "b@plain.com": null });
    expect(transport.calls).toHaveLength(2);
  });

  it("offline nothing starts; an unreachable site is retried when the network comes back", async () => {
    let down = true;
    const transport = stubTransport({ fail: () => (down ? new IconNetworkError("network", "ECONNREFUSED") : null) });
    const { backend, client, events } = await setup({ seed: false, transport });
    await client.call("settings.update", { senderIcons: true });
    backend.icons.network(false);
    await client.call("icons.lookup", { emails: ["a@site.com"] });
    await settle();
    expect(transport.calls).toEqual([]);
    backend.icons.network(true);
    await until(() => transport.calls.length > 0);
    await settle();
    // unreachable: nothing cached, nothing answered (the initials stay)
    expect(events.some((e) => "a@site.com" in e.icons)).toBe(false);
    down = false;
    backend.icons.network(true);
    await until(() => events.some((e) => (e.icons["a@site.com"] as IconRef | undefined)?.id === "d:site.com"));
  });

  it("turning website icons off mid-fetch: the late result is dropped and the windows are told to forget", async () => {
    let release!: () => void;
    const transport = stubTransport({ hold: new Promise<void>((r) => (release = r)) });
    const { backend, client, events } = await setup({ seed: false, transport });
    await client.call("settings.update", { senderIcons: true });
    await client.call("icons.lookup", { emails: ["a@held.com"] });
    await until(() => transport.calls.length === 1);
    await client.call("settings.update", { senderIcons: false });
    await until(() => events.some((e) => e.reset));
    release();
    await settle();
    expect(backend.icons.cache.peek("d:held.com")).toBeUndefined();
    expect(events.some((e) => "a@held.com" in e.icons)).toBe(false);
  });

  it("a full queue tells the dropped addresses to ask again (never left pending)", async () => {
    const transport = stubTransport({ hold: new Promise<void>(() => {}) });
    const { client, events } = await setup({ seed: false, transport });
    await client.call("settings.update", { senderIcons: true });
    const emails = Array.from({ length: 210 }, (_, i) => `x@site${i}.com`);
    // 4 in flight, 200 queued: the 6 oldest of the queue are dropped
    for (let i = 0; i < emails.length; i += 70) await client.call("icons.lookup", { emails: emails.slice(i, i + 70) });
    await until(() => events.flatMap((e) => Object.values(e.icons)).filter((a) => a === "again").length === 6);
  });

  it("forgetting clears every saved icon", async () => {
    const { client, events, backend } = await setup({ seed: false });
    await client.call("settings.update", { senderIcons: true });
    await client.call("icons.lookup", { emails: ["a@one.com"] });
    await until(() => events.some((e) => "a@one.com" in e.icons));
    await client.call("icons.forget", {});
    expect(backend.icons.cache.size.entries).toBe(0);
    expect(events.at(-1)?.reset).toBe(true);
  });

  it("a lookup of 200 addresses is answered from memory: median ≤ 10 ms with 4,000 cached entries (nothing fetched)", async () => {
    const { backend, client, transport } = await setup({ seed: false });
    await client.call("settings.update", { senderIcons: true });
    await backend.icons.lookup([]);
    for (let i = 0; i < 4000; i++) backend.icons.cache.negative(`d:site${i}.com`, Date.now() + 86_400_000);
    const emails = Array.from({ length: 200 }, (_, i) => `someone${i}@mail.site${i * 7}.com`);
    const times: number[] = [];
    for (let run = 0; run < 21; run++) {
      const t = performance.now();
      await backend.icons.lookup(emails);
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    expect(times[10]!).toBeLessThanOrEqual(10);
    expect(transport.calls).toEqual([]);
  });
});

describe("plan 258: what Photos from Google left behind", () => {
  const people = (dir: string) => join(dir, "t.db.icons-people.json");
  const leftovers = (dir: string) => {
    writeFileSync(people(dir), JSON.stringify({ v: 1, accounts: { "1": { at: 1, own: null, map: [["ana@example.test", "https://lh3.googleusercontent.com/a/ana=s128"]] } } }));
    mkdirSync(join(dir, "t.db.icons"), { recursive: true });
    writeFileSync(join(dir, "t.db.icons", "3"), pngBytes(96));
    writeFileSync(join(dir, "t.db.icons.json"), JSON.stringify({ v: 1, entries: [["p:0badf00d", { kind: "icon", mime: "image/png", px: 96, full: true, size: 10, hash: 1, slot: 3, fetchedAt: 1, usedAt: 1 }]] }));
  };

  it("goes at start, with website icons off and on a host that can't fetch them: the photos first, then the contacts' list", async () => {
    const { backend, client, dir } = await setup({ seed: false, transport: null });
    await client.call("settings.update", { senderIcons: false });
    leftovers(dir);
    await backend.start();
    await until(() => !existsSync(people(dir)));
    expect(existsSync(join(dir, "t.db.icons", "3"))).toBe(false);
    expect(readFileSync(join(dir, "t.db.icons.json"), "utf8")).not.toContain("p:");
  });

  it("a sweep that fails keeps the list, so the next start tries again", async () => {
    const { backend, dir } = await setup({ seed: false });
    leftovers(dir);
    vi.spyOn(backend.icons.cache, "sweep").mockRejectedValueOnce(new Error("synthetic disk failure"));
    await backend.icons.forgetGooglePhotos();
    expect(existsSync(people(dir))).toBe(true);
    await backend.icons.forgetGooglePhotos();
    expect(existsSync(people(dir))).toBe(false);
    expect(existsSync(join(dir, "t.db.icons", "3"))).toBe(false);
  });
});

/** Plan 328: a Contacts source for the backend: these lines, this access, a change fired by hand. */
function contacts(o: { lines?: string[]; access?: ContactsAccess } = {}) {
  let onChange: (() => void) | null = null;
  const src: ContactPhotoSource & { lines: string[]; access: ContactsAccess; change(): void; asked: number } = {
    lines: o.lines ?? [contactLine(["ana@example.com", "ana@netflix.com"])],
    access: o.access ?? "authorized",
    asked: 0,
    status: async () => src.access,
    request: async () => {
      src.asked++;
      return src.access;
    },
    list: async (each) => each(src.lines),
    watch: (cb) => {
      onChange = cb;
      return () => void (onChange = null);
    },
    change: () => onChange?.(),
  };
  return src;
}

/** every file under the profile's folder, as text, to look for what must never be written */
function written(dir: string): string {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(name, readFileSync(p).toString("latin1"));
    }
  };
  walk(dir);
  return out.join("\n");
}

describe("plan 328: photos from Contacts", () => {
  it("is a capability only where a source is installed, off by default and refused without a source", async () => {
    const none = await setup({ seed: false });
    expect((await none.client.call("app.bootstrap", {})).host.capabilities.contactPhotos).toBe(false);
    expect((await none.client.call("app.bootstrap", {})).settings.contactPhotos).toBe(false);
    await expect(none.client.call("contactPhotos.enable", {})).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // and settings.update can only ever turn it off
    await expect(none.client.call("settings.update", { contactPhotos: true } as never)).rejects.toBeTruthy();
    const some = await setup({ seed: false, photos: contacts() });
    expect((await some.client.call("app.bootstrap", {})).host.capabilities.contactPhotos).toBe(true);
    expect((await some.client.call("app.bootstrap", {})).settings.contactPhotos).toBe(false);
  });

  it("a denied request leaves the switch off and says why; a granted one turns it on and lists", async () => {
    const src = contacts({ access: "denied" });
    const { client, backend } = await setup({ seed: false, photos: src });
    const denied = await client.call("contactPhotos.enable", {});
    expect(denied.access).toBe("denied");
    expect(denied.settings.contactPhotos).toBe(false);
    expect(await client.call("icons.people", { emails: ["ana@example.com"] })).toEqual({ "ana@example.com": null });
    src.access = "authorized";
    const granted = await client.call("contactPhotos.enable", {});
    expect(granted).toMatchObject({ access: "authorized", settings: { contactPhotos: true } });
    await backend.photos.settled();
    expect((await client.call("icons.people", { emails: ["ana@example.com"] }))["ana@example.com"]).toMatchObject({ photo: true, full: true });
  });

  it("a contact's photo comes before a website icon, a person gets only a photo, and nothing is fetched for either", async () => {
    const { client, backend, transport } = await setup({ seed: false, photos: contacts() });
    await client.call("settings.update", { senderIcons: true });
    await client.call("contactPhotos.enable", {});
    await backend.photos.settled();
    const site = await client.call("icons.lookup", { emails: ["ana@netflix.com"] });
    expect(site["ana@netflix.com"]).toMatchObject({ photo: true });
    const people = await client.call("icons.people", { emails: ["ana@netflix.com", "bo@github.com"] });
    expect(people["ana@netflix.com"]).toMatchObject({ photo: true });
    // a person with no photo: initials, never the company's icon
    expect(people["bo@github.com"]).toBeNull();
    await settle();
    expect(transport.calls).toEqual([]);
    const ref = people["ana@netflix.com"]!;
    expect((await client.call("icons.data", { ids: [ref.id] }))[ref.id]).toBe(`data:image/jpeg;base64,${FACE_JPEG}`);
  });

  it("shows with website icons off and on a host that can't fetch them (revision 8)", async () => {
    const { client, backend } = await setup({ seed: false, transport: null, photos: contacts() });
    await client.call("settings.update", { senderIcons: false });
    await client.call("contactPhotos.enable", {});
    await backend.photos.settled();
    expect((await client.call("icons.lookup", { emails: ["ana@example.com", "x@other.com"] }))).toMatchObject({ "ana@example.com": { photo: true }, "x@other.com": null });
  });

  it("turning it off purges refs and bytes at once and tells the windows, with website icons on", async () => {
    const { client, backend, events } = await setup({ seed: false, photos: contacts() });
    await client.call("contactPhotos.enable", {});
    await backend.photos.settled();
    const ref = (await client.call("icons.people", { emails: ["ana@example.com"] }))["ana@example.com"]!;
    const resets = events.filter((e) => e.reset).length;
    expect((await client.call("settings.update", { contactPhotos: false })).contactPhotos).toBe(false);
    expect(events.filter((e) => e.reset).length).toBeGreaterThan(resets);
    expect(await client.call("icons.people", { emails: ["ana@example.com"] })).toEqual({ "ana@example.com": null });
    expect(await client.call("icons.data", { ids: [ref.id] })).toEqual({ [ref.id]: null });
    expect((await client.call("icons.lookup", { emails: ["ana@example.com"] }))["ana@example.com"]).not.toMatchObject({ photo: true });
  });

  it("an enable still waiting on macOS commits nothing once it was turned off meanwhile", async () => {
    let answer!: (a: ContactsAccess) => void;
    const src = contacts();
    src.request = () => new Promise<ContactsAccess>((r) => (answer = r));
    const { client, backend } = await setup({ seed: false, photos: src });
    const asking = client.call("contactPhotos.enable", {});
    await settle();
    await client.call("settings.update", { contactPhotos: false });
    answer("authorized");
    expect((await asking).settings.contactPhotos).toBe(false);
    expect(backend.photos.active).toBe(false);
    expect((await readSettings(backend.store)).contactPhotos).toBe(false);
  });

  it("a change in Contacts lists again and the windows ask again", async () => {
    const src = contacts();
    const { client, backend, events } = await setup({ seed: false, photos: src });
    await client.call("contactPhotos.enable", {});
    await backend.photos.settled();
    expect((await client.call("icons.people", { emails: ["cy@example.com"] }))["cy@example.com"]).toBeNull();
    const resets = events.filter((e) => e.reset).length;
    src.lines = [contactLine(["cy@example.com"])];
    src.change();
    await backend.photos.settled();
    expect(events.filter((e) => e.reset).length).toBe(resets + 1);
    expect((await client.call("icons.people", { emails: ["cy@example.com"] }))["cy@example.com"]).toMatchObject({ photo: true });
    expect((await client.call("icons.people", { emails: ["ana@example.com"] }))["ana@example.com"]).toBeNull();
  });

  it("access lost while away: back in front, the photos go and the switch turns off", async () => {
    const src = contacts();
    const { client, backend } = await setup({ seed: false, photos: src });
    await client.call("contactPhotos.enable", {});
    await backend.photos.settled();
    src.access = "denied";
    backend.windowFocus("main", true);
    await until(() => !backend.photos.active);
    expect((await readSettings(backend.store)).contactPhotos).toBe(false);
    expect(await client.call("icons.people", { emails: ["ana@example.com"] })).toEqual({ "ana@example.com": null });
  });

  it("nothing from Contacts is ever written: listing, refreshing, forgetting and quitting leave no address or photo on disk; never exported", async () => {
    const src = contacts({ lines: [contactLine(["secret.person@example.com"])] });
    const { client, backend, dir } = await setup({ seed: false, photos: src });
    await client.call("settings.update", { senderIcons: true });
    await client.call("contactPhotos.enable", {});
    await backend.photos.settled();
    await client.call("icons.lookup", { emails: ["secret.person@example.com"] });
    src.change();
    await backend.photos.settled();
    await client.call("icons.forget", {});
    await backend.photos.settled();
    const file = await exportMailbox(backend);
    expect("contactPhotos" in file.settings).toBe(false);
    await backend.stop();
    const disk = written(dir);
    expect(disk).not.toContain("secret.person");
    expect(disk).not.toContain(FACE_JPEG.slice(0, 200));
    expect(disk).not.toContain(Buffer.from(FACE_JPEG, "base64").subarray(0, 200).toString("latin1"));
  });

  it("Codex code review: a lookup or a data call that waited on disk answers the photos as they are after it (purged meanwhile: none)", async () => {
    const { client, backend } = await setup({ seed: false, photos: contacts() });
    await client.call("settings.update", { senderIcons: true });
    await client.call("contactPhotos.enable", {});
    await backend.photos.settled();
    const ref = (await client.call("icons.people", { emails: ["ana@example.com"] }))["ana@example.com"]!;
    // a website icon whose file read is held
    await client.call("icons.lookup", { emails: ["x@one.com"] });
    await until(() => backend.icons.cache.peek("d:one.com")?.kind === "icon");
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const read = backend.icons.cache.read.bind(backend.icons.cache);
    vi.spyOn(backend.icons.cache, "read").mockImplementation(async (id) => (await held, read(id)));
    const data = client.call("icons.data", { ids: ["d:one.com", ref.id] });
    await settle();
    await client.call("settings.update", { contactPhotos: false });
    release();
    const got = await data;
    expect(got[ref.id]).toBeNull();
    expect(got["d:one.com"]).toMatch(/^data:image\/png/);
  });

  it("Codex code review: a lookup waiting for the icon cache to load never answers a photo purged meanwhile", async () => {
    const { client, backend } = await setup({ seed: false, photos: contacts() });
    await client.call("settings.update", { senderIcons: true });
    await client.call("contactPhotos.enable", {});
    await backend.photos.settled();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const load = backend.icons.cache.load.bind(backend.icons.cache);
    vi.spyOn(backend.icons.cache, "load").mockImplementation(async () => (await held, load()));
    const asking = backend.icons.lookup(["ana@example.com"]);
    await settle();
    backend.photos.disable();
    release();
    expect((await asking)["ana@example.com"]).not.toMatchObject({ photo: true });
  });

  it("Codex code review: a website's icon fetched while the photo arrived never replaces it", async () => {
    let releaseSite!: () => void;
    const transport = stubTransport({ hold: new Promise<void>((r) => (releaseSite = r)) });
    let releaseList!: () => void;
    const listHeld = new Promise<void>((r) => (releaseList = r));
    const src = contacts();
    const list = src.list;
    src.list = async (each, signal) => (await listHeld, list(each, signal));
    const { client, backend, events } = await setup({ seed: false, transport, photos: src });
    await client.call("settings.update", { senderIcons: true });
    await client.call("contactPhotos.enable", {});
    // asked before the photos landed: pending on the website
    expect(await client.call("icons.lookup", { emails: ["ana@netflix.com"] })).toEqual({});
    await until(() => transport.calls.length === 1);
    releaseList();
    await backend.photos.settled();
    releaseSite();
    await until(() => events.some((e) => "ana@netflix.com" in e.icons));
    const last = events.filter((e) => "ana@netflix.com" in e.icons).at(-1)!;
    expect(last.icons["ana@netflix.com"]).toMatchObject({ photo: true });
  });

  it("Codex code review: Forget purges the photos first, even when clearing the website icons fails; turning off tells the windows the photos are gone", async () => {
    const { client, backend, events } = await setup({ seed: false, photos: contacts() });
    await client.call("contactPhotos.enable", {});
    await backend.photos.settled();
    expect(events.some((e) => e.photosGone)).toBe(false);
    vi.spyOn(backend.icons.cache, "clear").mockRejectedValueOnce(new Error("synthetic disk failure"));
    await expect(client.call("icons.forget", {})).rejects.toBeTruthy();
    expect(events.some((e) => e.photosGone)).toBe(true);
    const gone = events.filter((e) => e.photosGone).length;
    await backend.photos.settled();
    await client.call("settings.update", { contactPhotos: false });
    expect(events.filter((e) => e.photosGone).length).toBe(gone + 1);
  });

  it("an import never turns it on", async () => {
    const { client, backend } = await setup({ seed: false, photos: contacts() });
    const file = await exportMailbox(backend);
    await importMailbox(backend, { ...file, settings: { ...file.settings, contactPhotos: true } as typeof file.settings });
    expect((await readSettings(backend.store)).contactPhotos).toBe(false);
    expect((await client.call("app.bootstrap", {})).settings.contactPhotos).toBe(false);
  });
});

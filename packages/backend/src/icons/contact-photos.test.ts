/**
 * Plan 328: the Contacts lines' parser (against lines in the helper's format), the memory-only store's bounds, and the
 * switch's lifecycle against a fake source: one watcher subscribed before the first listing, coalesced refreshes, stale
 * results dropped, purges on turning off and on lost access, and an enable that commits only while it is current.
 */
import { CODES } from "@terno/core/diag";
import { contract, type ContactsAccess } from "@terno/core/rpc";
import { describe, expect, it, vi } from "vitest";
import { contactLine, FACE_JPEG, facePng } from "../test/contacts-fixtures";
import { pngBytes } from "../test/icons-fixtures";
import { ContactPhotos, ContactPhotoStore, MAX_PHOTO_BYTES, MAX_PHOTOS, MAX_TOTAL_BYTES, NoContactsSource, parseContactLine, PhotoSnapshot, type ContactPhotoSource } from "./contact-photos";

describe("parseContactLine", () => {
  it("reads a line as the helper prints it: lowercased addresses, the image's format and size from its bytes", () => {
    const c = parseContactLine(contactLine([" Ana.Ruiz@Example.com ", "ana@home.example"]));
    expect(c).toMatchObject({ emails: ["ana.ruiz@example.com", "ana@home.example"], mime: "image/jpeg", px: 40, data: FACE_JPEG });
    // JSONSerialization's escaped slashes read the same
    expect(parseContactLine(contactLine(["a@b.example"]).replace(/\//g, "\\/"))?.data).toBe(FACE_JPEG);
    expect(parseContactLine(contactLine(["a@b.example"], facePng(1)))?.mime).toBe("image/png");
  });

  it("skips what isn't one contact with an address and a picture", () => {
    for (const line of [
      "",
      "not json",
      "[]",
      JSON.stringify({ emails: [], image: FACE_JPEG }),
      JSON.stringify({ emails: ["no-at-sign", 3, null], image: FACE_JPEG }),
      JSON.stringify({ emails: ["a@b.example"] }),
      JSON.stringify({ emails: "a@b.example", image: FACE_JPEG }),
      contactLine(["a@b.example"], "%%% not base64 %%%"),
      // bytes that aren't an image, and a format a contact's thumbnail never is
      contactLine(["a@b.example"], Buffer.from("<html>hello</html> padding padding").toString("base64")),
      contactLine(["a@b.example"], Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"></svg>').toString("base64")),
      // too small to be a face
      contactLine(["a@b.example"], Buffer.from(pngBytes(8)).toString("base64")),
    ]) expect(parseContactLine(line), line.slice(0, 60)).toBeNull();
  });

  it("skips a thumbnail over the cap without decoding it", () => {
    const big = "A".repeat(Math.ceil((MAX_PHOTO_BYTES + 3000) / 3) * 4);
    const atob = vi.spyOn(globalThis, "atob");
    expect(parseContactLine(contactLine(["a@b.example"], big))).toBeNull();
    expect(atob).not.toHaveBeenCalled();
  });
});

describe("the store", () => {
  it("keeps each photo once, shared by a contact's addresses and by contacts with the same picture; the newest contact wins an address", () => {
    const store = new ContactPhotoStore();
    const s = new PhotoSnapshot(store);
    s.add(contactLine(["ana@example.com", "ana@home.example"]));
    s.add(contactLine(["bo@example.com"]));
    s.add(contactLine(["ana@example.com", "cy@example.com"], facePng(2)));
    store.replace(s);
    expect(store.size).toBe(2);
    const ana = store.ref("ANA@example.com")!;
    expect(ana).toMatchObject({ full: true, photo: true, px: 40 });
    expect(ana.id.startsWith("c:")).toBe(true);
    expect(store.ref("ana@home.example")!.id).toBe(ana.id);
    expect(store.ref("bo@example.com")!.id).toBe(ana.id);
    expect(store.ref("cy@example.com")!.id).not.toBe(ana.id);
    expect(store.dataUrl(ana.id)).toBe(`data:image/jpeg;base64,${FACE_JPEG}`);
    expect(store.ref("nobody@example.com")).toBeNull();
    expect(store.dataUrl("c:nothing")).toBeNull();
  });

  it("an id is the photo's: the same picture keeps its id across refreshes, a new one gets another", () => {
    const store = new ContactPhotoStore();
    const first = new PhotoSnapshot(store);
    first.add(contactLine(["ana@example.com"]));
    store.replace(first);
    const before = store.ref("ana@example.com")!.id;
    const again = new PhotoSnapshot(store);
    again.add(contactLine(["ana@example.com"]));
    // the unchanged photo is the one already held, not a second copy
    expect(again.photos.get(before)).toBe(store.photo(before));
    store.replace(again);
    expect(store.ref("ana@example.com")!.id).toBe(before);
    const changed = new PhotoSnapshot(store);
    changed.add(contactLine(["ana@example.com"], facePng(9)));
    store.replace(changed);
    expect(store.ref("ana@example.com")!.id).not.toBe(before);
  });

  it(`holds at most ${MAX_PHOTOS} photos, the newest contacts first`, () => {
    const s = new PhotoSnapshot(new ContactPhotoStore());
    for (let i = 0; i < MAX_PHOTOS + 50; i++) s.add(contactLine([`p${i}@example.com`], facePng(i, 16)));
    expect(s.photos.size).toBe(MAX_PHOTOS);
    expect(s.full).toBe(true);
    expect(s.addresses.has("p0@example.com")).toBe(true);
    expect(s.addresses.has(`p${MAX_PHOTOS}@example.com`)).toBe(false);
  });

  it(`holds at most ${MAX_TOTAL_BYTES / 1024 / 1024} MB of them`, () => {
    const s = new PhotoSnapshot(new ContactPhotoStore());
    // a 60 KB JPEG each (the face, then bytes after its end), distinct per contact
    const big = (n: number) => {
      const pad = Buffer.alloc(60_000);
      pad.writeUInt32BE(n);
      return Buffer.concat([Buffer.from(FACE_JPEG, "base64"), pad]).toString("base64");
    };
    let i = 0;
    for (; i < 400 && !s.full; i++) s.add(contactLine([`p${i}@example.com`], big(i)));
    expect(s.full).toBe(true);
    expect(s.bytes).toBeLessThanOrEqual(MAX_TOTAL_BYTES);
    expect(s.bytes).toBeGreaterThan(MAX_TOTAL_BYTES - 61_000);
    expect(s.photos.size).toBe(i - 1);
  });
});

/** A source the test drives: listings wait for `release`, changes are fired by hand. */
function fakeSource(o: { lines?: () => string[]; access?: ContactsAccess; status?: ContactsAccess } = {}) {
  const log: string[] = [];
  let onChange: (() => void) | null = null;
  const holds: (() => void)[] = [];
  let hold = false;
  let requestGate: Promise<void> | null = null;
  const src: ContactPhotoSource & {
    log: string[];
    change(): void;
    hold(on: boolean): void;
    release(): void;
    gateRequest(p: Promise<void> | null): void;
    statusNow: ContactsAccess;
  } = {
    log,
    statusNow: o.status ?? "authorized",
    async status() {
      log.push("status");
      return src.statusNow;
    },
    async request() {
      log.push("request");
      if (requestGate) await requestGate;
      return o.access ?? "authorized";
    },
    async list(each, signal) {
      log.push("list");
      if (hold) await new Promise<void>((r) => holds.push(r));
      signal.throwIfAborted();
      await each(o.lines?.() ?? [contactLine(["ana@example.com"])]);
    },
    watch(cb) {
      log.push("watch");
      onChange = cb;
      return () => {
        log.push("unwatch");
        onChange = null;
      };
    },
    change: () => onChange?.(),
    hold: (on) => void (hold = on),
    release: () => holds.splice(0).forEach((r) => r()),
    gateRequest: (p) => void (requestGate = p),
  };
  return src;
}

function service(source: ContactPhotoSource | null, on = { value: true }) {
  const changed = vi.fn();
  const turnOff = vi.fn(async () => void (on.value = false));
  const photos = new ContactPhotos(source, { on: async () => on.value, turnOff, changed, yieldTurn: async () => {} });
  return { photos, changed, turnOff, on };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("the lifecycle", () => {
  it("subscribes before the first listing, and lists at start only while on", async () => {
    const src = fakeSource();
    const { photos, changed } = service(src);
    await photos.start();
    await photos.settled();
    expect(src.log).toEqual(["watch", "list"]);
    expect(photos.store.ref("ana@example.com")).not.toBeNull();
    expect(changed).toHaveBeenCalledTimes(1);

    const off = fakeSource();
    const quiet = service(off, { value: false });
    await quiet.photos.start();
    expect(off.log).toEqual([]);
  });

  it("changes during a listing coalesce into one more refresh", async () => {
    let n = 0;
    const src = fakeSource({ lines: () => [contactLine(["ana@example.com"], facePng(++n))] });
    const { photos } = service(src);
    src.hold(true);
    await photos.start();
    await tick();
    src.change();
    src.change();
    src.change();
    src.hold(false);
    src.release();
    await photos.settled();
    expect(src.log.filter((l) => l === "list")).toHaveLength(2);
    // the second listing's photo is the one shown
    expect(photos.store.dataUrl(photos.store.ref("ana@example.com")!.id)).toContain(facePng(2));
  });

  it("turning off purges at once, stops watching, and a listing still under way lands nowhere", async () => {
    const src = fakeSource();
    const { photos, changed } = service(src);
    await photos.start();
    await photos.settled();
    const id = photos.store.ref("ana@example.com")!.id;
    src.hold(true);
    src.change();
    await tick();
    photos.disable();
    expect(photos.store.size).toBe(0);
    expect(photos.store.dataUrl(id)).toBeNull();
    expect(src.log.at(-1)).toBe("unwatch");
    expect(changed).toHaveBeenCalledTimes(2);
    // a listing landing asks again; a purge says the photos are gone, so windows drop them at once
    expect(changed.mock.calls).toEqual([[false], [true]]);
    src.release();
    await photos.settled();
    expect(photos.store.size).toBe(0);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("an enable commits only when granted and still current", async () => {
    const denied = service(fakeSource({ access: "denied" }), { value: false });
    const commit = vi.fn(async () => {});
    expect(await denied.photos.enable(commit)).toBe("denied");
    expect(commit).not.toHaveBeenCalled();

    let release!: () => void;
    const src = fakeSource();
    src.gateRequest(new Promise<void>((r) => (release = r)));
    const { photos } = service(src, { value: false });
    let current: (() => boolean) | null = null;
    const asking = photos.enable(async (c) => void (current = c));
    await tick();
    // turned off while macOS still asks: the answer that comes later is no longer current
    photos.disable();
    release();
    expect(await asking).toBe("authorized");
    expect(current!()).toBe(false);

    const fine = service(fakeSource(), { value: false });
    let ok: (() => boolean) | null = null;
    await fine.photos.enable(async (c) => void (ok = c));
    expect(ok!()).toBe(true);
  });

  it("refuses to enable without a source", async () => {
    const { photos } = service(null);
    expect(photos.available).toBe(false);
    await expect(photos.enable(async () => {})).rejects.toBeInstanceOf(NoContactsSource);
  });

  it("a lost access, seen when a window comes back, purges and turns the switch off; granted, nothing happens", async () => {
    const src = fakeSource();
    const { photos, turnOff } = service(src);
    await photos.start();
    await photos.settled();
    await photos.recheck();
    expect(turnOff).not.toHaveBeenCalled();
    expect(photos.store.size).toBe(1);
    src.statusNow = "denied";
    await photos.recheck();
    expect(turnOff).toHaveBeenCalledTimes(1);
    expect(photos.store.size).toBe(0);
    expect(photos.active).toBe(false);
    // off: nothing is asked of macOS any more
    const asked = src.log.filter((l) => l === "status").length;
    await photos.recheck();
    expect(src.log.filter((l) => l === "status")).toHaveLength(asked);
  });

  it("forget purges and lists again while on; close leaves nothing and lands nothing", async () => {
    const src = fakeSource();
    const { photos } = service(src);
    await photos.start();
    await photos.settled();
    await photos.forget();
    await photos.settled();
    expect(src.log).toEqual(["watch", "list", "unwatch", "watch", "list"]);
    expect(photos.store.size).toBe(1);
    src.hold(true);
    src.change();
    await tick();
    photos.close();
    src.release();
    await photos.settled();
    expect(photos.store.size).toBe(0);
    photos.begin();
    expect(photos.active).toBe(false);
  });

  it("a restart lists again from the switch (nothing was kept anywhere)", async () => {
    const on = { value: true };
    const first = service(fakeSource(), on);
    await first.photos.start();
    await first.photos.settled();
    first.photos.close();
    const src = fakeSource();
    const second = service(src, on);
    expect(second.photos.store.size).toBe(0);
    await second.photos.start();
    await second.photos.settled();
    expect(src.log).toEqual(["watch", "list"]);
    expect(second.photos.store.size).toBe(1);
  });
});

describe("Codex code review", () => {
  it("macOS's prompt has ten minutes, not a call's usual deadline (#3)", () => {
    expect(contract["contactPhotos.enable"].timeoutMs).toBeGreaterThanOrEqual(600_000);
  });

  it("diagnostics say how long a listing took, never how many contacts or bytes (#10)", async () => {
    expect([...CODES["icons.contacts"].fields]).toEqual(["durationMs"]);
    const listed = vi.fn();
    const photos = new ContactPhotos(fakeSource(), { on: async () => true, turnOff: async () => {}, changed: () => {}, yieldTurn: async () => {}, listed, now: () => 5 });
    await photos.start();
    await photos.settled();
    expect(listed.mock.calls).toEqual([[0]]);
  });
});

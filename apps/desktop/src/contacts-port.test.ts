/** Plan 328: the backend's Contacts source over the parent port: answers matched by id, a listing's batches in order. */
import { describe, expect, it } from "vitest";
import { MainContactPhotos } from "./contacts-port";
import type { BackendToMain } from "./ipc";

function port() {
  const sent: BackendToMain[] = [];
  const source = new MainContactPhotos((m) => sent.push(m));
  const last = () => sent.at(-1) as Extract<BackendToMain, { type: "contacts" }>;
  return { source, sent, last };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("MainContactPhotos", () => {
  it("asks main for status and request and reads the access it answers", async () => {
    const { source, last } = port();
    const status = source.status();
    expect(last()).toMatchObject({ type: "contacts", op: "status" });
    source.receive({ type: "contacts-result", id: last().id, ok: true, access: "notDetermined" });
    expect(await status).toBe("notDetermined");
    const request = source.request();
    source.receive({ type: "contacts-result", id: last().id, ok: false });
    await expect(request).rejects.toThrow();
  });

  it("hands a listing's batches over one at a time, in order, and settles after the last", async () => {
    const { source, last } = port();
    const seen: string[] = [];
    let release!: () => void;
    const first = new Promise<void>((r) => (release = r));
    const listing = source.list(async (lines) => {
      if (lines[0] === "a") await first;
      seen.push(...lines);
    }, new AbortController().signal);
    const id = last().id;
    source.receive({ type: "contacts-lines", id, lines: ["a"] });
    source.receive({ type: "contacts-lines", id, lines: ["b", "c"] });
    source.receive({ type: "contacts-result", id, ok: true });
    let done = false;
    void listing.then(() => (done = true));
    await tick();
    expect(seen).toEqual([]);
    expect(done).toBe(false);
    release();
    await listing;
    expect(seen).toEqual(["a", "b", "c"]);
  });

  it("Codex code review: acknowledges each batch once it was taken, so main reads on", async () => {
    const { source, sent, last } = port();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const listing = source.list(async () => held, new AbortController().signal);
    const id = last().id;
    source.receive({ type: "contacts-lines", id, lines: ["a"] });
    await tick();
    expect(sent.filter((m) => m.type === "contacts-ack")).toEqual([]);
    release();
    await tick();
    expect(sent.filter((m) => m.type === "contacts-ack")).toEqual([{ type: "contacts-ack", id }]);
    source.receive({ type: "contacts-result", id, ok: true });
    await listing;
  });

  it("a cancelled listing tells main and ignores what still comes", async () => {
    const { source, sent, last } = port();
    const ctl = new AbortController();
    const seen: string[] = [];
    const listing = source.list(async (lines) => void seen.push(...lines), ctl.signal);
    const id = last().id;
    ctl.abort();
    await expect(listing).rejects.toBeTruthy();
    expect(sent.at(-1)).toEqual({ type: "contacts-cancel", id });
    source.receive({ type: "contacts-lines", id, lines: ["late"] });
    await tick();
    expect(seen).toEqual([]);
  });

  it("watches while subscribed, and hears main's changes", () => {
    const { source, sent } = port();
    let changes = 0;
    const stop = source.watch(() => changes++);
    expect(sent.at(-1)).toEqual({ type: "contacts-watch", on: true });
    source.receive({ type: "contacts-changed" });
    expect(changes).toBe(1);
    stop();
    expect(sent.at(-1)).toEqual({ type: "contacts-watch", on: false });
    source.receive({ type: "contacts-changed" });
    expect(changes).toBe(1);
  });
});

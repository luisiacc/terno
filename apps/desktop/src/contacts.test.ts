/** Plan 328: main's runs of the Contacts reader, against a fake child (never the real reader or anyone's Contacts). */
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { BATCH, ContactsReader, DEBOUNCE_MS, LineSplitter, LIST_ARGS, MAX_LINE, parseAccess, type ReaderChild } from "./contacts";

class FakeChild extends EventEmitter implements ReaderChild {
  readonly out = new EventEmitter() as EventEmitter & { setEncoding(): void };
  readonly input = { ended: false, end: () => void (this.input.ended = true), on: () => {} };
  killed: string | null = null;
  constructor(readonly args: string[]) {
    super();
    this.out.setEncoding = () => {};
  }
  get stdout() {
    return this.out as unknown as ReaderChild["stdout"];
  }
  get stdin() {
    return this.input;
  }
  print(text: string) {
    this.out.emit("data", text);
  }
  exit(code: number | null) {
    this.emit("close", code);
  }
  kill(signal?: string) {
    this.killed = signal ?? "SIGTERM";
    queueMicrotask(() => this.exit(null));
  }
}

function reader() {
  const children: FakeChild[] = [];
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  const onChange = vi.fn();
  const onFailure = vi.fn();
  const r = new ContactsReader({
    path: "/Applications/Terno.app/Contents/Resources/bin/terno-contacts",
    spawn: (_command, args) => {
      const c = new FakeChild(args);
      children.push(c);
      return c;
    },
    onChange,
    onFailure,
    setTimeout: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return t as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (t) => void ((t as unknown as { cleared: boolean }).cleared = true),
  });
  const fire = () => {
    for (const t of timers.splice(0)) if (!t.cleared) t.fn();
  };
  return { r, children, onChange, onFailure, timers, fire };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("parseAccess and LineSplitter", () => {
  it("reads the four words and nothing else", () => {
    for (const w of ["notDetermined", "denied", "restricted", "authorized"]) expect(parseAccess(`${w}\n`)).toBe(w);
    expect(() => parseAccess("")).toThrow();
    expect(() => parseAccess("granted")).toThrow();
  });

  it("splits lines across chunks and drops one too long to be a contact, without holding it", () => {
    const s = new LineSplitter();
    expect(s.push('{"a":1}\n{"b"')).toEqual(['{"a":1}']);
    expect(s.push(':2}\n\n')).toEqual(['{"b":2}']);
    expect(s.push("x".repeat(MAX_LINE + 10))).toEqual([]);
    expect(s.push("x".repeat(MAX_LINE))).toEqual([]);
    expect(s.push('tail\n{"c":3}\n')).toEqual(['{"c":3}']);
  });
});

describe("ContactsReader", () => {
  it("status and request run the reader once each and read its word", async () => {
    const { r, children } = reader();
    const status = r.status();
    children[0]!.print("denied\n");
    children[0]!.exit(0);
    expect(await status).toBe("denied");
    expect(children[0]!.args).toEqual(["status"]);
    const request = r.request();
    children[1]!.print("authorized\n");
    children[1]!.exit(0);
    expect(await request).toBe("authorized");
    expect(children[1]!.args).toEqual(["request"]);
  });

  it("a listing streams its lines in batches as they come, with the store's bounds; no access fails it", async () => {
    const { r, children } = reader();
    const got: string[][] = [];
    const listing = r.list((lines) => got.push(lines));
    const child = children[0]!;
    expect(child.args).toEqual(["list", ...LIST_ARGS]);
    const lines = Array.from({ length: BATCH + 3 }, (_, i) => `{"emails":["p${i}@example.com"],"image":"x"}`);
    child.print(lines.slice(0, 2).join("\n") + "\n");
    expect(got).toEqual([lines.slice(0, 2)]);
    child.print(lines.slice(2).join("\n") + "\n");
    child.exit(0);
    await listing;
    expect(got.flat()).toEqual(lines);
    expect(got.every((b) => b.length <= BATCH)).toBe(true);

    const refused = r.list(() => {});
    children[1]!.exit(3);
    await expect(refused).rejects.toThrow();
  });

  it("a cancelled listing kills its run", async () => {
    const { r, children } = reader();
    const ctl = new AbortController();
    const listing = r.list(() => {}, ctl.signal);
    ctl.abort();
    await expect(listing).rejects.toBeTruthy();
    expect(children[0]!.killed).toBe("SIGTERM");
  });

  it("watches only while asked, a burst of changes is one, and stopping closes its stdin", async () => {
    const { r, children, onChange, timers, fire } = reader();
    r.watch(true);
    r.watch(true);
    expect(children).toHaveLength(1);
    expect(children[0]!.args).toEqual(["watch"]);
    children[0]!.print("changed\nchanged\n");
    children[0]!.print("changed\n");
    expect(timers.filter((t) => !t.cleared)).toHaveLength(1);
    expect(timers.at(-1)!.ms).toBe(DEBOUNCE_MS);
    fire();
    expect(onChange).toHaveBeenCalledTimes(1);
    r.watch(false);
    expect(children[0]!.input.ended).toBe(true);
    expect(children[0]!.killed).toBe("SIGTERM");
    await tick();
    expect(r.watcherRunning).toBe(false);
  });

  it("a watcher that stops on its own is started again a few times and lists again; stopped, never", async () => {
    const { r, children, onChange, onFailure, fire } = reader();
    r.watch(true);
    children[0]!.exit(1);
    expect(onFailure).toHaveBeenCalledWith(1);
    fire();
    expect(children).toHaveLength(2);
    expect(onChange).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) {
      children.at(-1)!.exit(1);
      fire();
    }
    expect(children.length).toBeLessThanOrEqual(7);
    r.stop();
    const n = children.length;
    fire();
    expect(children).toHaveLength(n);
  });

  it("stop ends every run under way (the backend went)", async () => {
    const { r, children } = reader();
    const listing = r.list(() => {});
    r.watch(true);
    r.stop();
    await expect(listing).rejects.toBeTruthy();
    expect(children.every((c) => c.killed === "SIGTERM")).toBe(true);
  });
});

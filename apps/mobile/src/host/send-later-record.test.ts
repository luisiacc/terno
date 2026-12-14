import { beforeEach, expect, it, vi } from "vitest";

const disk = new Map<string, string>();

vi.mock("expo-file-system", () => ({
  Paths: { document: { uri: "file:///phone/Documents/" } },
  File: class {
    constructor(private url: string) {}
    get exists() {
      return disk.has(this.url);
    }
    textSync() {
      return disk.get(this.url)!;
    }
    writeSync(text: string) {
      disk.set(this.url, text);
    }
  },
}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-web-browser", () => ({}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

async function launch() {
  vi.resetModules();
  return (await import("./send-later-record")).sendLaterRecord;
}

beforeEach(() => disk.clear());

it("plan 449: Don't send if they reply is off until turned on, kept across launches, and a torn file reads as off", async () => {
  const first = await launch();
  expect(first.unlessReply()).toBe(false);
  const heard = vi.fn();
  first.subscribe(heard);
  first.setUnlessReply(true);
  expect(first.unlessReply()).toBe(true);
  expect(heard).toHaveBeenCalledOnce();
  expect((await launch()).unlessReply()).toBe(true);
  for (const k of disk.keys()) disk.set(k, "{not json");
  expect((await launch()).unlessReply()).toBe(false);
});

it("plan 449: the hold-Send tip is shown once, whatever the switch does", async () => {
  const first = await launch();
  expect(first.tipShown()).toBe(false);
  first.setUnlessReply(true);
  first.markTipShown();
  const next = await launch();
  expect(next.tipShown()).toBe(true);
  expect(next.unlessReply()).toBe(true);
});

it("plan 449 (Codex review 3): a send op's end is said once ever, the last 200 kept", async () => {
  const first = await launch();
  expect(first.opsSaid.has("a")).toBe(false);
  first.opsSaid.add("a");
  for (let i = 0; i < 250; i++) first.opsSaid.add(`n${i}`);
  const next = await launch();
  expect(next.opsSaid.has("n249")).toBe(true);
  expect(next.opsSaid.has("a")).toBe(false);
  expect(next.opsSaid.has("n50")).toBe(true);
  expect(next.opsSaid.has("n49")).toBe(false);
});

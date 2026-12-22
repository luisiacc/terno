import { beforeEach, expect, it, vi } from "vitest";
import type { LifecyclePort, PostedNotice } from "./lifecycle-native";

const disk = new Map<string, string>();
vi.mock("expo-file-system", () => ({
  Paths: { document: { uri: "file:///phone/Documents/" } },
  File: class {
    constructor(private url: string) {}
    get exists() { return disk.has(this.url); }
    textSync() { return disk.get(this.url)!; }
    write(text: string) { disk.set(this.url, text); }
  },
}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-web-browser", () => ({}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

/** a cold launch over the same disk */
async function launch() {
  vi.resetModules();
  return import("./wake-record");
}
beforeEach(() => disk.clear());

it("plan 540: a wake iOS cut short is still there at the next launch, whose own refresh is another", async () => {
  vi.useFakeTimers({ now: 1000 });
  const first = await launch();
  first.wakeRecord.begin(first.refreshWake(1), "refresh", 1000);
  vi.setSystemTime(60_000);
  const next = await launch();
  next.wakeRecord.begin(next.refreshWake(1), "refresh", 60_000);
  const port = { refreshDone: vi.fn() } as unknown as LifecyclePort;
  next.notedPort(port).refreshDone(1, true);
  expect(next.wakeRecord.read().map((w) => w.result)).toEqual([null, "finished"]);
  expect(port.refreshDone).toHaveBeenCalledWith(1, true);
  vi.useRealTimers();
});

it("a post is noted with nothing it says, and iOS's refusal still reaches the caller", async () => {
  const { notedPort, wakeRecord } = await launch();
  const notice: PostedNotice = { id: "mail-1", title: "Ana Ruiz", subtitle: "Invoice", body: "Could you pay", thread: "thread-1", category: "mail", data: "{}" };
  const post = vi.fn(async () => {});
  const port = { post } as unknown as LifecyclePort;
  await notedPort(port).post(notice);
  post.mockRejectedValueOnce(new Error("not allowed"));
  await expect(notedPort(port).post(notice)).rejects.toThrow("not allowed");
  expect(wakeRecord.read().map((w) => [w.kind, w.result])).toEqual([["post", "posted"], ["post", "refused"]]);
  expect([...disk.values()].join()).not.toMatch(/Ana|Invoice|pay|mail-1/);
});

import type { RpcLike } from "@terno/client/rpc";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { storageJob, type Removed } from "./storage-job";

/** a mailbox whose removal waits until told, and whose progress events the test sends */
function mailbox() {
  const heard: ((p: { jobId: string; done: number; total: number }) => void)[] = [];
  const asked: Record<string, unknown>[] = [];
  let finish: (r: { threads: number; messages: number; compact: string } | Error) => void = () => {};
  const client = {
    on: (_: string, fn: (p: { jobId: string; done: number; total: number }) => void) => (heard.push(fn), () => heard.splice(heard.indexOf(fn), 1)),
    call: (_: string, params: Record<string, unknown>) => {
      asked.push(params);
      return new Promise((resolve, reject) => (finish = (r) => (r instanceof Error ? reject(r) : resolve(r))));
    },
  } as unknown as RpcLike;
  return { client, heard, asked, finish: (r: Parameters<typeof finish>[0]) => finish(r) };
}

beforeAll(() => setLocale("en", en));

describe("freeing up space (plan 383 §4)", () => {
  it("follows its own job's progress only, says what it removed, then measures again", async () => {
    const m = mailbox();
    const said: Removed[] = [];
    storageJob.setAge(90);
    const finished = storageJob.get().finished;
    const running = storageJob.remove(m.client, ["spam", "trash"], "this iPhone", (r) => said.push(r));
    expect(storageJob.removingIn(m.client)).toBe(true);
    // another mailbox's page doesn't show it
    expect(storageJob.removingIn({} as RpcLike)).toBe(false);
    expect(m.asked[0]).toMatchObject({ buckets: ["spam", "trash"], olderThanDays: 90 });
    const jobId = m.asked[0]!.jobId as string;
    m.heard.forEach((h) => h({ jobId: "someone-else", done: 9, total: 10 }));
    expect(storageJob.get().percent).toBe(0);
    m.heard.forEach((h) => h({ jobId, done: 1, total: 4 }));
    expect(storageJob.get().percent).toBe(25);
    // nothing else starts meanwhile
    await storageJob.remove(m.client, ["inbox"], "this iPhone", (r) => said.push(r));
    expect(m.asked).toHaveLength(1);
    m.finish({ threads: 3, messages: 7, compact: "done" });
    await running;
    expect(said).toEqual([{ text: "Removed 3 conversations from this iPhone." }]);
    expect(storageJob.get()).toMatchObject({ removing: false, percent: 0, finished: finished + 1 });
    expect(m.heard).toHaveLength(0);
  });

  it("says when nothing went, and a failure as an error", async () => {
    const said: Removed[] = [];
    const a = mailbox();
    const first = storageJob.remove(a.client, ["trash"], "this iPhone", (r) => said.push(r));
    a.finish({ threads: 0, messages: 0, compact: "none" });
    await first;
    const b = mailbox();
    const second = storageJob.remove(b.client, ["trash"], "this iPhone", (r) => said.push(r));
    b.finish(new Error("Terno is already freeing up space. Wait for it to finish."));
    await second;
    expect(said).toEqual([{ text: en["storage.nothingRemoved"] }, { text: "Terno is already freeing up space. Wait for it to finish.", error: true }]);
    expect(storageJob.get().removing).toBe(false);
  });

  it("keeps what's chosen: a view toggled in and out", () => {
    const was = storageJob.get().picked.has("inbox");
    storageJob.toggle("inbox");
    expect(storageJob.get().picked.has("inbox")).toBe(!was);
    storageJob.toggle("inbox");
    expect(storageJob.get().picked.has("inbox")).toBe(was);
  });
});

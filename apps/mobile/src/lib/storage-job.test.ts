import type { RpcLike } from "@terno/client/rpc";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { StorageReport } from "@terno/core";
import { askSession, clearAsk } from "./ask";
import { clearAiData, storageJob, type Removed, type ToRemove } from "./storage-job";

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
    const running = storageJob.remove(m.client, ["spam", "trash"], 90, "this iPhone", (r) => said.push(r));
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
    await storageJob.remove(m.client, ["inbox"], 90, "this iPhone", (r) => said.push(r));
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
    const first = storageJob.remove(a.client, ["trash"], 365, "this iPhone", (r) => said.push(r));
    a.finish({ threads: 0, messages: 0, compact: "none" });
    await first;
    const b = mailbox();
    const second = storageJob.remove(b.client, ["trash"], 365, "this iPhone", (r) => said.push(r));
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

/** a report where Trash holds `threads` conversations older than every age */
const report = (threads: number): StorageReport => ({
  disk: null,
  compactPending: false,
  at: 0,
  buckets: [{ bucket: "trash", threads, messages: threads, bytes: threads * 1000, removable: Array.from({ length: 5 }, () => ({ threads, messages: threads, bytes: threads * 1000 })) }],
});

/** a mailbox whose report is the next of `reports` each time it's asked, and whose removal answers at once */
function measured(reports: StorageReport[]) {
  const removed: Record<string, unknown>[] = [];
  const client = {
    on: () => () => {},
    call: async (method: string, params: Record<string, unknown>) => {
      if (method === "storage.report") return reports.length > 1 ? reports.shift()! : reports[0]!;
      removed.push(params);
      return { threads: 1, messages: 1, compact: "done" };
    },
  } as unknown as RpcLike;
  return { client, removed };
}

describe("Free up space's confirmation (plan 383, Astra's review 6)", () => {
  afterEach(() => {
    storageJob.setAge(365);
    if (!storageJob.get().picked.has("trash")) storageJob.toggle("trash");
  });

  it("says what's there when it asks, and removes what it said: the views and age as confirmed", async () => {
    // the page's report said 2; the window changed since, and 5 are there now
    const m = measured([report(5)]);
    storageJob.setAge(180);
    const asked: ToRemove[] = [];
    await storageJob.confirmRemove(m.client, "this iPhone", async (what) => {
      asked.push(what);
      // chosen differently while the question is open: the removal is still what was asked
      storageJob.setAge(30);
      return true;
    }, () => {});
    expect(asked.map((a) => [a.amount.threads, a.age])).toEqual([[5, 180]]);
    expect(m.removed).toEqual([expect.objectContaining({ buckets: expect.arrayContaining(["trash"]), olderThanDays: 180 })]);
  });

  it("asks again when more would go than it said, and removes nothing it wasn't told", async () => {
    const m = measured([report(2), report(7), report(7)]);
    const asked: number[] = [];
    await storageJob.confirmRemove(m.client, "this iPhone", async (what) => (asked.push(what.amount.threads), asked.length < 3), () => {});
    expect(asked).toEqual([2, 7]);
    expect(m.removed).toHaveLength(1);
    const no = measured([report(4)]);
    await storageJob.confirmRemove(no.client, "this iPhone", async () => false, () => {});
    expect(no.removed).toEqual([]);
  });
});

describe("Clear AI data (plan 383, Astra's review 9)", () => {
  it("leaves Ask's conversation to the backend's word: a question asked meanwhile stays", async () => {
    const client = { on: () => () => {}, call: async (method: string) => (method === "ai.summaries.clear" ? { ok: true, shared: "pending" } : { ok: true }) } as unknown as RpcLike;
    const session = askSession(client);
    expect(await clearAiData(client)).toEqual({ pending: true });
    expect(askSession(client)).toBe(session);
    clearAsk();
  });
});

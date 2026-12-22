import { describe, expect, it } from "vitest";
import { begun, ended, wakeDetails, WAKES_KEPT, wakesOf, type Wake, type WakeFacts } from "./wake-log";

/** Plan 540 stage 0: the wakes' log and the details a person copies */
const at = Date.UTC(2026, 11, 22, 9);

describe("plan 540: the wakes' log", () => {
  it("keeps the newest, each from its beginning, and only its first end", () => {
    let log: Wake[] = [];
    for (let i = 0; i < WAKES_KEPT + 5; i++) log = begun(log, { id: `w${i}`, kind: "mail", at: at + i });
    expect(log).toHaveLength(WAKES_KEPT);
    expect(log[0]!.id).toBe("w5");
    log = ended(log, "w24", "expired", at + 24 + 900);
    log = ended(log, "w24", "failed", at + 24 + 5000);
    expect(log.at(-1)).toEqual({ id: "w24", kind: "mail", at: at + 24, result: "expired", ms: 900 });
    // gone from the log meanwhile: nothing comes back
    expect(ended(log, "w0", "updated", at)).toEqual(log);
  });

  it("reads back what it wrote, and leaves out what it didn't", () => {
    const log = ended(begun([], { id: "a", kind: "refresh", at }), "a", "finished", at + 10);
    expect(wakesOf(JSON.stringify(log))).toEqual(log);
    for (const text of [null, "", "{", "{}", "null"]) expect(wakesOf(text)).toEqual([]);
    expect(wakesOf(JSON.stringify([null, 3, { id: "b", kind: "subject", at }, { id: "c", kind: "post", at, result: "Hi Ana, the invoice" }]))).toEqual([{ id: "c", kind: "post", at, result: null, ms: null }]);
  });

  it("the details: newest first, one iOS cut short says so, times in UTC", () => {
    const facts: WakeFacts = {
      now: at, app: "1.1 (7)", os: "ios 26", permission: "granted", background: { refresh: "available", lowPower: false },
      settings: { notifications: true, preview: true, fasterChecks: false }, push: { registered: true, watching: 1, renewAt: at }, pro: true, devices: "off",
      accounts: [{ kind: "gmail", lastSyncAt: at }],
      wakes: ended(begun(begun([], { id: "a", kind: "refresh", at: at - 1000 }), { id: "b", kind: "mail", at }), "a", "finished", at),
    };
    const said = JSON.parse(wakeDetails(facts)) as { wakes: unknown[]; push: unknown; accounts: unknown };
    expect(said.wakes).toEqual([
      { at: "2026-12-22T09:00:00.000Z", kind: "mail", result: "unfinished", ms: null },
      { at: "2026-12-22T08:59:59.000Z", kind: "refresh", result: "finished", ms: 1000 },
    ]);
    expect(said.push).toEqual({ registered: true, watching: 1, renewAt: "2026-12-22T09:00:00.000Z" });
    expect(said.accounts).toEqual([{ kind: "gmail", lastSyncAt: "2026-12-22T09:00:00.000Z" }]);
  });
});

// Plan 475 stage 2: the calendar's outbox takes its changes one at a time (Astra's stage 2 review #1): two at once never
// read the same state and write over each other, so a pending edit is never erased by another account's push finishing.
import type { MailStore } from "@terno/store";
import { describe, expect, it } from "vitest";
import { CalendarOutbox } from "./outbox";

describe("the calendar outbox", () => {
  it("two changes at once both land, even when the store answers slowly", async () => {
    const kept = new Map<string, unknown>();
    const store = { settings: { get: async (k: string, d: unknown) => (kept.has(k) ? kept.get(k) : d), set: async (k: string, v: unknown) => { await new Promise((r) => setTimeout(r, 5)); kept.set(k, structuredClone(v)); } } } as unknown as Pick<MailStore, "settings">;
    const outbox = new CalendarOutbox(store);
    await outbox.update((o) => ({ ...o, saves: [1, 2] }));
    await Promise.all([
      outbox.update((o) => ({ ...o, saves: o.saves.filter((s) => s !== 1) })),
      outbox.update((o) => ({ ...o, saves: [...o.saves, 3] })),
      outbox.update((o) => ({ ...o, conflicts: [...o.conflicts, 4] })),
    ]);
    expect(await outbox.read()).toMatchObject({ saves: [2, 3], conflicts: [4] });
    expect(kept.get("calendar.outbox")).toMatchObject({ saves: [2, 3], conflicts: [4] });
  });

  it("a change that fails leaves the next one to run", async () => {
    let fail = true;
    const kept = new Map<string, unknown>();
    const store = { settings: { get: async (k: string, d: unknown) => (kept.has(k) ? kept.get(k) : d), set: async (k: string, v: unknown) => { if (fail) { fail = false; throw new Error("disk"); } kept.set(k, v); } } } as unknown as Pick<MailStore, "settings">;
    const outbox = new CalendarOutbox(store);
    await expect(outbox.update((o) => ({ ...o, saves: [1] }))).rejects.toThrow("disk");
    await outbox.update((o) => ({ ...o, saves: [...o.saves, 2] }));
    expect((await outbox.read()).saves).toEqual([2]);
  });
});

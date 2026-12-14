import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fakeEngine, settle } from "../test/fake-engine";
import { reminderSaid, remindedSaid, setReminder } from "./reminders";

beforeAll(() => setLocale("en", en));

const NOW = new Date(2026, 11, 13, 9, 0).getTime();
const TOMORROW_9 = new Date(2026, 11, 14, 9, 0).getTime();
const row = (over = {}) => ({ threadId: 7, dueAt: TOMORROW_9, kind: "always" as const, createdAt: 1, ...over });

describe("the phone's reminders from Ask (plan 448 §4)", () => {
  it("says what it's about, whose too; a reminder if nobody answers says that instead", () => {
    expect(reminderSaid(row(), { subject: "Lease" }, NOW)).toBe("I'll remind you about “Lease” tomorrow at 9:00 AM");
    expect(reminderSaid(row(), { subject: "Lease", from: "Marta" }, NOW)).toBe("I'll remind you about “Lease” from Marta tomorrow at 9:00 AM");
    expect(reminderSaid(row({ kind: "noReply" }), { subject: "Lease" }, NOW)).toBe("I'll remind you tomorrow at 9:00 AM if they don't answer");
    expect(reminderSaid(row(), undefined, NOW)).toBe("I'll remind you tomorrow at 9:00 AM");
  });

  it("one a sentence set: its Undo takes back exactly that row and says so", async () => {
    const e = fakeEngine();
    const say = vi.fn();
    const r = remindedSaid(e.rpc, { reminder: row(), subject: "Lease" } as never, say);
    await r.undo();
    expect(e.calls).toEqual([{ method: "reminders.restore", params: { drop: [row()], put: [] } }]);
    expect(say).toHaveBeenCalledWith("Reminder removed");
  });

  it("the sheet's pick replaces the conversation's; its Undo puts that one back; a failure says so", async () => {
    const old = row({ dueAt: TOMORROW_9 + 1 });
    const e = fakeEngine({ "reminders.set": () => ({ rows: [row()], replaced: [old] }) });
    const r = await setReminder(e.rpc, 7, TOMORROW_9, "always", () => {}, () => NOW);
    expect(e.calls[0]).toEqual({ method: "reminders.set", params: { threadIds: [7], dueAt: TOMORROW_9, kind: "always" } });
    expect(r.ok).toBe(true);
    if (r.ok) await r.undo();
    expect(e.calls[1]).toEqual({ method: "reminders.restore", params: { drop: [row()], put: [old] } });
    const failing = fakeEngine({ "reminders.set": () => Promise.reject(new Error("x")) });
    expect(await setReminder(failing.rpc, 7, TOMORROW_9, "always", () => {}, () => NOW)).toEqual({ ok: false, text: "Couldn't set the reminder" });
    await settle();
  });

  it("a time gone by replaces nothing: refused before it's asked (Codex's code review, 10)", async () => {
    const e = fakeEngine({ "reminders.set": () => ({ rows: [row()], replaced: [] }) });
    expect(await setReminder(e.rpc, 7, TOMORROW_9, "always", () => {}, () => TOMORROW_9)).toEqual({ ok: false, text: "Pick a time in the future." });
    expect(e.calls).toEqual([]);
  });
});

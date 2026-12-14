import type { RpcLike } from "@terno/client/rpc";
import type { Draft, ScheduledInfo } from "@terno/core/rpc";
import { describe, expect, it, vi } from "vitest";
import { heldBackKey, live, ownSoonest, rescheduleScheduled, scheduledEntries, scheduledReply, tomorrowWords, scheduledLabel, scheduledNote, scheduledWhen, sendScheduledNow, setScheduledUnlessReply, takeBackScheduled, takeBackText } from "./scheduled";

const NOW = new Date(2026, 11, 13, 9, 0).getTime();
const HOUR = 3_600_000;
const item = (over: Partial<ScheduledInfo> = {}): ScheduledInfo => ({ draftId: 4, sendAt: NOW + HOUR, accountId: 1, threadId: null, mode: "new", to: [{ name: "Ana Ruiz", email: "ana@ruiz.example" }], subject: "Lunch", error: null, retryAt: null, ...over });
const fail = (code: string, message = "nope") => Object.assign(new Error(message), { code });

/** answers by method; a function answer is called with the params */
function rpc(answers: Record<string, unknown>) {
  const calls: [string, unknown][] = [];
  const r = {
    call: vi.fn(async (m: string, p: unknown) => {
      calls.push([m, p]);
      const a = answers[m];
      if (a instanceof Error) throw a;
      return typeof a === "function" ? (a as (p: unknown) => unknown)(p) : a;
    }),
  } as unknown as RpcLike;
  return { r, calls };
}

describe("plan 449: this phone's scheduled sends", () => {
  it("soonest first, the Mail scope's", () => {
    const snapshot = { items: [item({ draftId: 1, sendAt: NOW + 2 * HOUR }), item({ draftId: 2, sendAt: NOW + HOUR, accountId: 2 }), item({ draftId: 3, sendAt: NOW + 3 * HOUR })], failed: [] };
    expect(ownSoonest(snapshot, null).map((s) => s.draftId)).toEqual([2, 1, 3]);
    expect(ownSoonest(snapshot, [1]).map((s) => s.draftId)).toEqual([1, 3]);
    expect(ownSoonest(undefined, null)).toEqual([]);
  });

  it("a row's time carries its condition; its one line says what's wrong first, then what's under way, then where it sends from", () => {
    expect(scheduledWhen(item({ unlessReply: true }), NOW)).toMatch(/ · if no reply$/);
    expect(scheduledNote(item(), NOW)).toBeNull();
    expect(scheduledNote(item({ here: true }), NOW)).toEqual({ text: "Sends from this device only", danger: false });
    expect(scheduledNote(item({ here: true, checking: true }), NOW)!.text).toBe("Checking for a reply before it goes.");
    expect(scheduledNote(item({ publishing: true, checking: true }), NOW)!.text).toMatch(/^The new time reaches your other devices/);
    expect(scheduledNote(item({ error: "Offline.", retryAt: NOW + HOUR, publishing: true }), NOW)).toMatchObject({ danger: true, text: expect.stringMatching(/^Couldn’t send yet: Offline\. Trying again/) });
    expect(scheduledNote(item({ cancelling: true, error: "x" }), NOW)!.text).toMatch(/^It won’t be sent/);
    expect(scheduledNote(item({ unsure: true, cancelling: true }), NOW)).toMatchObject({ danger: true, text: expect.stringMatching(/may not have been sent/) });
  });

  it("VoiceOver reads to whom and when with the condition, the subject, and the line", () => {
    expect(scheduledLabel(item(), NOW)).toMatch(/^Scheduled to Ana Ruiz, sends .+, Lunch$/);
    expect(scheduledLabel(item({ unlessReply: true, here: true, subject: "" }), NOW)).toMatch(/^Scheduled to Ana Ruiz, sends .+ unless they reply, \(no subject\), Sends from this device only$/i);
  });

  it("Codex 4: taking one back reopens only after a confirmed cancel and a fresh read; pending, gone and refused say so", async () => {
    const draft = { id: 4 } as Draft;
    const ok = rpc({ "scheduled.cancel": { ok: true }, "drafts.list": [draft] });
    const reopen = vi.fn(async () => true);
    expect(await takeBackScheduled(ok.r, 4, reopen)).toEqual({ kind: "reopened" });
    expect(ok.calls.map((c) => c[0])).toEqual(["scheduled.cancel", "drafts.list"]);
    expect(reopen).toHaveBeenCalledWith(draft);
    expect(await takeBackScheduled(ok.r, 4, async () => false)).toEqual({ kind: "kept" });
    const pending = rpc({ "scheduled.cancel": { ok: true, pending: true } });
    const never = vi.fn(async () => true);
    expect(await takeBackScheduled(pending.r, 4, never)).toEqual({ kind: "pending" });
    expect(never).not.toHaveBeenCalled();
    expect(await takeBackScheduled(rpc({ "scheduled.cancel": fail("NOT_FOUND") }).r, 4, never)).toEqual({ kind: "tooLate" });
    expect(await takeBackScheduled(rpc({ "scheduled.cancel": fail("CONFLICT", "This message is being sent from another of your devices.") }).r, 4, never)).toEqual({ kind: "refused", message: "This message is being sent from another of your devices." });
    expect(await takeBackScheduled(rpc({ "scheduled.cancel": { ok: true }, "drafts.list": [] }).r, 4, never)).toEqual({ kind: "kept" });
    expect(takeBackText({ kind: "kept" })).toEqual({ text: "It’s back in Drafts." });
    expect(takeBackText({ kind: "refused", message: "x" })).toEqual({ text: "x", error: true });
  });

  it("Codex 2 and 6: a new time is checked against the clock and the send as it is now; its Undo puts that time back only while nothing moved it since", async () => {
    // the store: a new time is what the list says next
    let listed: Partial<ScheduledInfo> | null = { sendAt: NOW + HOUR };
    const r = rpc({
      "scheduled.reschedule": (p: { sendAt: number }) => ((listed = { ...listed, sendAt: p.sendAt }), { ok: true }),
      "scheduled.list": () => ({ items: listed ? [item(listed)] : [], failed: [] }),
    });
    expect(await rescheduleScheduled(r.r, 4, NOW - 1, () => NOW)).toEqual({ ok: false, message: "Pick a time in the future." });
    expect(r.calls).toHaveLength(0);
    const done = await rescheduleScheduled(r.r, 4, NOW + 2 * HOUR, () => NOW);
    expect(done.ok).toBe(true);
    expect(r.calls.map((c) => c[0])).toEqual(["scheduled.list", "scheduled.reschedule"]);
    expect(r.calls[1]).toEqual(["scheduled.reschedule", { draftId: 4, sendAt: NOW + 2 * HOUR }]);
    await (done as { undo: () => Promise<void> }).undo();
    expect(r.calls.at(-1)).toEqual(["scheduled.reschedule", { draftId: 4, sendAt: NOW + HOUR }]);
    // moved again since: nothing changes, and it says why
    listed = { sendAt: NOW + 5 * HOUR };
    const again = await rescheduleScheduled(r.r, 4, NOW + 3 * HOUR, () => NOW);
    listed = { sendAt: NOW + 4 * HOUR };
    const count = r.calls.length;
    await expect((again as { undo: () => Promise<void> }).undo()).rejects.toThrow("Its time changed again since");
    expect(r.calls.slice(count).map((c) => c[0])).toEqual(["scheduled.list"]);
    // the old time gone by: it stays at the new one
    listed = { sendAt: NOW + HOUR };
    let clock = NOW;
    const late = await rescheduleScheduled(r.r, 4, NOW + 2 * HOUR, () => clock);
    clock = NOW + HOUR + 1;
    const before = r.calls.length;
    await expect((late as { undo: () => Promise<void> }).undo()).rejects.toThrow("The earlier time has passed");
    expect(r.calls.slice(before).map((c) => c[0])).toEqual(["scheduled.list"]);
    // gone, or being cancelled, since the menu opened: nothing is changed (Codex review 6)
    listed = null;
    expect(await rescheduleScheduled(r.r, 4, NOW + 2 * HOUR, () => NOW)).toEqual({ ok: false, message: expect.stringMatching(/isn't scheduled anymore/) });
    listed = { sendAt: NOW + HOUR, cancelling: true };
    const n = r.calls.length;
    expect(await rescheduleScheduled(r.r, 4, NOW + 2 * HOUR, () => NOW)).toEqual({ ok: false, message: expect.stringMatching(/^It won’t be sent/) });
    expect(await sendScheduledNow(r.r, 4, () => NOW)).toMatch(/^It won’t be sent/);
    expect(r.calls.slice(n).map((c) => c[0])).toEqual(["scheduled.list", "scheduled.list"]);
  });

  it("Codex 6: Send now is now on the clock, with `now`; an ordinary change never sets it", async () => {
    const r = rpc({ "scheduled.reschedule": { ok: true }, "scheduled.list": { items: [item()], failed: [] } });
    expect(await sendScheduledNow(r.r, 4, () => NOW)).toBeNull();
    expect(r.calls[1]).toEqual(["scheduled.reschedule", { draftId: 4, sendAt: NOW, now: true }]);
    expect(await sendScheduledNow(rpc({ "scheduled.reschedule": fail("NOT_FOUND"), "scheduled.list": { items: [item()], failed: [] } }).r, 4)).toMatch(/isn't scheduled anymore/);
  });

  it("Codex review 2: a new time asked while the condition is changing waits for it, so neither fences the other out", async () => {
    const order: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const r = {
      call: vi.fn(async (m: string) => {
        order.push(m);
        if (m === "scheduled.unlessReply") await held;
        return m === "scheduled.list" ? { items: [item({ draftId: 7 })], failed: [] } : { ok: true };
      }),
    } as unknown as RpcLike;
    const turned = setScheduledUnlessReply(r, 7, true);
    const moved = rescheduleScheduled(r, 7, NOW + 3 * HOUR, () => NOW);
    await new Promise((res) => setTimeout(res, 0));
    expect(order).toEqual(["scheduled.unlessReply"]);
    release();
    expect(await turned).toBeNull();
    expect((await moved).ok).toBe(true);
    expect(order).toEqual(["scheduled.unlessReply", "scheduled.list", "scheduled.reschedule"]);
  });

  it("Codex 11: Don't send if they reply changes one at a time per send, and a refusal keeps the backend's why", async () => {
    const order: string[] = [];
    let release!: () => void;
    const first = new Promise<void>((r) => (release = r));
    const r = {
      call: vi.fn(async (_m: string, p: { on: boolean }) => {
        order.push(`start ${p.on}`);
        if (p.on) await first;
        order.push(`end ${p.on}`);
        return { ok: true };
      }),
    } as unknown as RpcLike;
    const a = setScheduledUnlessReply(r, 4, true);
    const b = setScheduledUnlessReply(r, 4, false);
    await new Promise((res) => setTimeout(res, 0));
    expect(order).toEqual(["start true"]);
    release();
    expect(await a).toBeNull();
    expect(await b).toBeNull();
    expect(order).toEqual(["start true", "end true", "start false", "end false"]);
    expect(await setScheduledUnlessReply(rpc({ "scheduled.unlessReply": fail("BAD_REQUEST", "Only a reply can wait for an answer.") }).r, 5, true)).toBe("Only a reply can wait for an answer.");
    expect(await setScheduledUnlessReply(rpc({ "scheduled.unlessReply": new Error("offline") }).r, 6, true)).toBe("Couldn’t change whether it waits for a reply");
  });
});

describe("plan 449 §4: a scheduled send's menu", () => {
  const acts = () => ({ sendNow: vi.fn(), at: vi.fn(), pick: vi.fn(), edit: vi.fn() });

  it("offers Send now, Tomorrow at 8:00 AM, Pick a date… and Edit message; what opens a sheet or the composer waits for this one to go", () => {
    const a = acts();
    const entries = scheduledEntries(item(), NOW, a);
    expect(entries.map((e) => e.key)).toEqual(["now", "tomorrow", "pick", "edit"]);
    expect(entries.filter((e) => e.after).map((e) => e.key)).toEqual(["pick", "edit"]);
    const tomorrow = entries[1]!;
    expect(tomorrow).toMatchObject(tomorrowWords(new Date(2026, 11, 14, 8, 0).getTime(), NOW));
    expect(tomorrow.label).toBe("Tomorrow at 8:00 AM");
    tomorrow.onPress!();
    expect(a.at).toHaveBeenCalledWith(new Date(2026, 11, 14, 8, 0).getTime());
  });

  it("while it's cancelling it offers nothing (Codex 6)", () => {
    expect(scheduledEntries(item({ cancelling: true }), NOW, acts())).toEqual([]);
  });

  it("the switch is a reply's that's still in its conversation", () => {
    expect(scheduledReply(item({ mode: "reply", threadId: 9 }))).toBe(true);
    expect(scheduledReply(item({ mode: "replyAll", threadId: 9 }))).toBe(true);
    expect(scheduledReply(item({ mode: "reply", threadId: null }))).toBe(false);
    expect(scheduledReply(item({ mode: "forward", threadId: 9 }))).toBe(false);
  });

  it("its head follows the snapshot: the send as opened until one is read, then as it is, and gone once it's left", () => {
    const shown = item();
    expect(live(undefined, shown)).toBe(shown);
    expect(live({ items: [item({ sendAt: NOW + 5 * HOUR })], failed: [] }, shown)!.sendAt).toBe(NOW + 5 * HOUR);
    expect(live({ items: [], failed: [] }, shown)).toBeNull();
  });

  it("a list of drafts reads again when a draft is scheduled or comes back, not when a time changes (Codex 7)", () => {
    const a = heldBackKey({ items: [item({ draftId: 2 }), item({ draftId: 1 })], failed: [] });
    expect(heldBackKey({ items: [item({ draftId: 1, sendAt: NOW + 9 * HOUR }), item({ draftId: 2 })], failed: [] })).toBe(a);
    expect(heldBackKey({ items: [item({ draftId: 1 })], failed: [] })).not.toBe(a);
    // one that couldn't go is a draft again
    expect(heldBackKey({ items: [item({ draftId: 1 })], failed: [{ id: "f", draftId: 2, subject: "", kind: "failed", message: "" } as never] })).not.toBe(a);
    expect(heldBackKey(undefined)).toBe("");
  });
});

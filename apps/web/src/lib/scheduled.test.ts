// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import type { ScheduledInfo } from "@terno/core/rpc";

const mocks = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("~/rpc/connection", () => ({ client: { call: mocks.call, on: vi.fn() } }));
const compose = vi.hoisted(() => ({ openStoredDraft: vi.fn(async () => {}) }));
vi.mock("~/lib/compose", () => compose);
const sound = vi.hoisted(() => ({ playSendSound: vi.fn(), primeSendSound: vi.fn() }));
vi.mock("~/lib/sounds", () => sound);

const { applyScheduled, useScheduled } = await import("./scheduled");
const { useDrafts } = await import("./drafts");

const item = (draftId: number): ScheduledInfo => ({ draftId, sendAt: 1, accountId: 1, threadId: null, mode: "new", to: [], subject: "Budget", error: null, retryAt: null });
const stored = (id: number) => ({ id, generation: "g", accountId: 1, threadId: null, format: 2, mode: "new", to: [], cc: [], bcc: [], subject: "Budget", subjectEdited: false, bodyText: "x", bodyHtml: "", attachments: [], quotedText: "", includeQuote: false, inReplyToMessageId: null, forwardOfMessageId: null, uiState: "collapsed", revision: 1, updatedAt: 1 });

it("a draft no longer scheduled (unscheduled in another window, given back) is loaded here, even when its drafts event came first", async () => {
  mocks.call.mockImplementation(async (method: string) => (method === "drafts.list" ? [stored(5)] : { ok: true }));
  applyScheduled({ items: [item(5)], failed: [] });
  expect(useScheduled.getState().byDraft.has(5)).toBe(true);
  // the drafts event came while it was still scheduled here: skipped
  const { loadDrafts } = await import("./drafts");
  await loadDrafts();
  expect(Object.values(useDrafts.getState().drafts).some((d) => d.id === 5)).toBe(false);
  // the snapshot without it brings it in
  applyScheduled({ items: [], failed: [] });
  await vi.waitFor(() => expect(Object.values(useDrafts.getState().drafts).some((d) => d.id === 5)).toBe(true));
});

it("plan 182 (Codex critique #4): a hold that couldn't go (listed now, or given back) has nothing coming: its card goes", async () => {
  const { holdSend, heldById, resetHeldSends } = await import("./held-sends");
  const add = (draftId: number) => holdSend({ draftId, accountId: 1, threadId: 3, mode: "reply", subject: "Budget", to: [], cc: [], bodyHtml: null, bodyText: "x", attachments: [], goesAt: Date.now() + 5000, windowMs: 5000, sentHere: true, cancel: async () => true });
  try {
    add(31);
    add(32);
    applyScheduled({ items: [{ ...item(31), error: "Offline" }], failed: [{ id: "f", draftId: 32, subject: "Budget", message: "Gone", at: 1 }] });
    expect(heldById(31)).toBeUndefined();
    expect(heldById(32)).toBeUndefined();
  } finally {
    resetHeldSends();
  }
});

it("Undo send waiting on the backend: the draft comes back opened only if nothing newer took its place (series review)", async () => {
  const { cancelHeldSend } = await import("./scheduled");
  const { holdSend } = await import("./held-sends");
  const { resetSnacks, runUndo, useSnack } = await import("./snack");
  const { pinning, usePinned } = await import("./pinned-draft-state");
  const { setApp } = await import("~/state/app");
  const pin = vi.fn(() => true);
  pinning.pin = pin;
  /** Undo asked for, the backend's answer held while `meanwhile` happens */
  const undoWhile = async (draftId: number, meanwhile: () => void, pinned = false) => {
    let answer!: () => void;
    mocks.call.mockImplementation((method: string) => method === "scheduled.cancel" ? new Promise((r) => (answer = () => r({ ok: true }))) : Promise.resolve(method === "drafts.list" ? [stored(draftId)] : { ok: true }));
    resetSnacks();
    holdSend({ draftId, accountId: 1, threadId: null, mode: "new", subject: "Budget", to: [], cc: [], bodyHtml: null, bodyText: "x", attachments: [], goesAt: Date.now() + 5000, windowMs: 5000, sentHere: true, cancel: (cancelled) => cancelHeldSend(draftId, pinned, cancelled) });
    const undoing = runUndo(useSnack.getState().undo!);
    await vi.waitFor(() => expect(answer).toBeTypeOf("function"));
    meanwhile();
    answer();
    await undoing;
  };
  try {
    // nothing else since: back in the composer
    await undoWhile(11, () => {});
    expect(compose.openStoredDraft).toHaveBeenCalledTimes(1);
    // another message opened meanwhile: it keeps the composer, and the draft is said to be in Drafts
    compose.openStoredDraft.mockClear();
    setApp({ compose: null });
    await undoWhile(12, () => setApp({ compose: { key: "newer", seq: 1 } }));
    expect(compose.openStoredDraft).not.toHaveBeenCalled();
    expect(useSnack.getState().current?.message).toBe("Not sent. It’s back in your drafts.");
    expect(Object.values(useDrafts.getState().drafts).some((d) => d.id === 12)).toBe(true);
    // writing somewhere else meanwhile: the same
    const field = document.createElement("textarea");
    document.body.append(field);
    await undoWhile(13, () => field.focus());
    expect(compose.openStoredDraft).not.toHaveBeenCalled();
    field.remove();
    // from the pinned card, with another draft pinned since: that one stays pinned
    await undoWhile(14, () => usePinned.setState({ key: "newer-pinned" }), true);
    expect(pin).not.toHaveBeenCalled();
    expect(compose.openStoredDraft).not.toHaveBeenCalled();
    // and with nothing pinned since, back on the card
    await undoWhile(15, () => {}, true);
    expect(pin).toHaveBeenCalledTimes(1);
  } finally {
    resetSnacks();
    usePinned.setState({ key: null });
  }
});

it("plan 170 (Codex critique #4): a scheduled message's Send now is a send, so it sounds; a new time or a failure doesn't", async () => {
  const { rescheduleScheduled } = await import("./scheduled");
  mocks.call.mockImplementation(async () => ({ ok: true }));
  mocks.call.mockClear();
  await rescheduleScheduled(5, 1000);
  expect(sound.playSendSound).not.toHaveBeenCalled();
  await rescheduleScheduled(5, 1, true);
  expect(sound.primeSendSound).toHaveBeenCalledOnce();
  expect(sound.playSendSound).toHaveBeenCalledOnce();
  // plan 435 (owner): Send now says so, so a conditional send goes without waiting for a mail check; a new time doesn't
  expect(mocks.call).toHaveBeenNthCalledWith(1, "scheduled.reschedule", { draftId: 5, sendAt: 1000 });
  expect(mocks.call).toHaveBeenNthCalledWith(2, "scheduled.reschedule", { draftId: 5, sendAt: 1, now: true });
  mocks.call.mockImplementation(async () => { throw new Error("offline"); });
  await rescheduleScheduled(5, 1, true);
  expect(sound.playSendSound).toHaveBeenCalledOnce();
});

it("plan 371 (Astra's review 3): Edit message while Terno can't be reached says the cancel waits, and opens nothing", async () => {
  const { editScheduled } = await import("./scheduled");
  const { resetSnacks, useSnack } = await import("./snack");
  resetSnacks();
  compose.openStoredDraft.mockClear();
  mocks.call.mockImplementation(async (method: string) => (method === "scheduled.cancel" ? { ok: true, pending: true } : method === "drafts.list" ? [stored(41)] : { ok: true }));
  applyScheduled({ items: [item(41)], failed: [] });
  expect(await editScheduled(41)).toBe(false);
  expect(compose.openStoredDraft).not.toHaveBeenCalled();
  expect(useScheduled.getState().byDraft.has(41)).toBe(true);
  expect(useSnack.getState().current?.message).toBe("It won’t be sent. Terno finishes cancelling it once it’s back online, and the draft comes back then.");
});

it("plan 435: a send stopped by a reply is said plainly (who replied, where the draft is), not as a failure; the rows name the condition", async () => {
  const { useSnack } = await import("./snack");
  const { scheduledLabel, scheduledParts, scheduledWhenShort } = await import("./scheduled");
  mocks.call.mockImplementation(async () => ({ ok: true }));
  applyScheduled({ items: [], failed: [{ id: "r1", draftId: 9, subject: "Re: Lunch", message: "Ana replied, so your follow-up wasn’t sent. It’s in Drafts.", at: 1, kind: "replied", who: "Ana" }] });
  expect(useSnack.getState().current).toMatchObject({ message: "Ana replied, so your follow-up wasn’t sent. It’s in Drafts.", tone: "neutral" });
  expect(useSnack.getState().current?.action?.label).toBe("Open draft");
  expect(mocks.call).toHaveBeenCalledWith("scheduled.ackFailed", { ids: ["r1"] });
  const at = new Date(2026, 9, 23, 9, 0).getTime();
  // one time format and one short form wherever a scheduled send is described in a line (the UI rating): "… at 9:00 AM",
  // "unless they reply"; the strip's rows the compact form, as a row's date (rating round 2): "… 9:00 AM · if no reply"
  expect(scheduledParts({ sendAt: at, unlessReply: true })).toEqual([expect.stringMatching(/^\S.* at 9:00\sAM$/), "unless they reply"]);
  expect(scheduledParts({ sendAt: at })).toEqual([scheduledParts({ sendAt: at, unlessReply: true })[0]]);
  expect(scheduledWhenShort({ sendAt: at, unlessReply: true })).toMatch(/^\S.* 9:00\sAM · if no reply$/);
  expect(scheduledWhenShort({ sendAt: at })).toMatch(/^\S.* 9:00\sAM$/);
  expect(scheduledLabel({ sendAt: at, unlessReply: true }, "Ana")).toMatch(/^Scheduled to Ana, sends .+ unless they reply$/);
  expect(scheduledLabel({ sendAt: at, unlessReply: true }, "Ana", true)).toMatch(/^Scheduled on another device to Ana, sends .+ unless they reply$/);
});

it("plan 435 (Codex's code review): a new time for a reply that waits for an answer keeps saying so", async () => {
  const { rescheduleScheduled } = await import("./scheduled");
  const { resetSnacks, useSnack } = await import("./snack");
  resetSnacks();
  mocks.call.mockImplementation(async () => ({ ok: true }));
  applyScheduled({ items: [{ ...item(41), mode: "reply", threadId: 3, unlessReply: true }], failed: [] });
  await rescheduleScheduled(41, Date.now() + 86_400_000);
  expect(useSnack.getState().current?.message).toMatch(/^Will send .+ unless they reply$/);
  applyScheduled({ items: [], failed: [] });
  resetSnacks();
});

it("plan 435 (the owner's pick B1): the condition turned in a scheduled reply's menu shows at once (off: nor held for a check), and is put back with a word when refused", async () => {
  const { setScheduledUnlessReply } = await import("./scheduled");
  const { resetSnacks, useSnack } = await import("./snack");
  resetSnacks();
  let answer: () => void = () => {};
  mocks.call.mockImplementation((method: string) => (method === "scheduled.unlessReply" ? new Promise<{ ok: true }>((r) => { answer = () => r({ ok: true }); }) : Promise.resolve({ ok: true })));
  applyScheduled({ items: [{ ...item(51), mode: "reply", threadId: 3, unlessReply: true, checking: true }], failed: [] });
  const off = setScheduledUnlessReply(51, false);
  expect(useScheduled.getState().byDraft.get(51)).not.toHaveProperty("unlessReply");
  expect(useScheduled.getState().byDraft.get(51)).not.toHaveProperty("checking");
  await vi.waitFor(() => expect(mocks.call).toHaveBeenLastCalledWith("scheduled.unlessReply", { draftId: 51, on: false }));
  answer();
  await off;
  mocks.call.mockImplementation(async (method: string) => {
    if (method === "scheduled.unlessReply") throw new Error("This message is no longer scheduled.");
    return { ok: true };
  });
  await setScheduledUnlessReply(51, true);
  expect(useScheduled.getState().byDraft.get(51)?.unlessReply).toBeUndefined();
  expect(useSnack.getState().current?.message).toBe("Couldn’t change whether it waits for a reply");
  applyScheduled({ items: [], failed: [] });
  resetSnacks();
});

it("plan 435 (B1, Codex's code review): quick presses reach the backend one after another, each as pressed, so a quick on-then-off ends off", async () => {
  const { setScheduledUnlessReply } = await import("./scheduled");
  const answers: (() => void)[] = [];
  const asked: boolean[] = [];
  mocks.call.mockImplementation((method: string, p: { on?: boolean }) => {
    if (method !== "scheduled.unlessReply") return Promise.resolve({ ok: true });
    asked.push(p.on!);
    return new Promise<{ ok: true }>((r) => answers.push(() => r({ ok: true })));
  });
  applyScheduled({ items: [{ ...item(61), mode: "reply", threadId: 3 }], failed: [] });
  const on = setScheduledUnlessReply(61, true);
  const off = setScheduledUnlessReply(61, false);
  expect(useScheduled.getState().byDraft.get(61)?.unlessReply).toBeUndefined();
  await Promise.resolve();
  // the second waits for the first's answer
  expect(asked).toEqual([true]);
  answers.shift()!();
  await on;
  await vi.waitFor(() => expect(asked).toEqual([true, false]));
  answers.shift()!();
  await off;
  applyScheduled({ items: [], failed: [] });
});

it("plan 435 (B1, Codex's code review, round 2): two refused presses in a row end as the backend has it, not as the first press showed", async () => {
  const { setScheduledUnlessReply } = await import("./scheduled");
  const { resetSnacks } = await import("./snack");
  const refusals: (() => void)[] = [];
  mocks.call.mockImplementation((method: string) => {
    if (method !== "scheduled.unlessReply") return Promise.resolve({ ok: true });
    return new Promise((_, reject) => refusals.push(() => reject(new Error("Terno can’t be reached right now."))));
  });
  applyScheduled({ items: [{ ...item(71), mode: "reply", threadId: 3 }], failed: [] });
  const on = setScheduledUnlessReply(71, true);
  const off = setScheduledUnlessReply(71, false);
  await vi.waitFor(() => expect(refusals).toHaveLength(1));
  refusals.shift()!();
  await on;
  // the second press still shows: it's the one asked for now
  expect(useScheduled.getState().byDraft.get(71)?.unlessReply).toBeUndefined();
  await vi.waitFor(() => expect(refusals).toHaveLength(1));
  refusals.shift()!();
  await off;
  expect(useScheduled.getState().byDraft.get(71)?.unlessReply).toBeUndefined();
  // started on, both refused: back on
  applyScheduled({ items: [{ ...item(72), mode: "reply", threadId: 3, unlessReply: true }], failed: [] });
  const a = setScheduledUnlessReply(72, false);
  const b = setScheduledUnlessReply(72, true);
  const c = setScheduledUnlessReply(72, false);
  for (const p of [a, b, c]) {
    await vi.waitFor(() => expect(refusals).toHaveLength(1));
    refusals.shift()!();
    await p;
  }
  expect(useScheduled.getState().byDraft.get(72)?.unlessReply).toBe(true);
  applyScheduled({ items: [], failed: [] });
  resetSnacks();
});

it("undo of a reschedule uses expectedSendAt atomically and maps stale/gone refusals to accurate notices", async () => {
  const { rescheduleScheduled } = await import("./scheduled");
  const { resetSnacks, runUndo, useSnack } = await import("./snack");
  resetSnacks();
  const past = Date.now() - 10_000;
  const future = Date.now() + 86_400_000;

  const expectRefusal = async (before: number, error: { code: string; details?: { reason: string } }, expectedMessage: string) => {
    mocks.call.mockClear();
    mocks.call.mockImplementation(async () => ({ ok: true }));
    applyScheduled({ items: [{ ...item(81), sendAt: before }], failed: [] });
    await rescheduleScheduled(81, future);
    mocks.call.mockClear();
    mocks.call.mockRejectedValueOnce(error);
    await runUndo(useSnack.getState().undo!);
    expect(mocks.call).toHaveBeenCalledWith("scheduled.reschedule", { draftId: 81, sendAt: before, expectedSendAt: future });
    expect(useSnack.getState().current?.message).toBe(expectedMessage);
  };

  await expectRefusal(past, { code: "STALE", details: { reason: "past" } }, "The earlier time has passed, so it stays at the new one.");
  await expectRefusal(future - 60_000, { code: "STALE", details: { reason: "moved" } }, "Its time changed again since, so it stays as it is.");
  await expectRefusal(future - 60_000, { code: "STALE", details: { reason: "cancelling" } }, "It won’t be sent. Terno finishes cancelling it once it’s back online, and the draft comes back then.");
  await expectRefusal(future - 60_000, { code: "NOT_FOUND" }, "It was already sent or cancelled.");

  // Unchanged and ahead: succeeds with expectedSendAt
  const later = Date.now() + 60_000;
  mocks.call.mockClear();
  mocks.call.mockImplementation(async () => ({ ok: true }));
  applyScheduled({ items: [{ ...item(81), sendAt: later }], failed: [] });
  await rescheduleScheduled(81, future);
  mocks.call.mockClear();
  await runUndo(useSnack.getState().undo!);
  expect(mocks.call).toHaveBeenCalledWith("scheduled.reschedule", { draftId: 81, sendAt: later, expectedSendAt: future });
  applyScheduled({ items: [], failed: [] });
  resetSnacks();
});

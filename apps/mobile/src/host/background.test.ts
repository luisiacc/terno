import { describe, expect, it, vi } from "vitest";
import { backgroundChecks, CHECK_MS, REFRESH_EVERY_S, type BackgroundDeps, type CheckedMailbox } from "./background";
import type { Which } from "./mailbox";

/** Plan 381 §6: the phone's checks behind other apps, against fakes of the module's port and the mailbox. */

function setup(o: { active?: boolean; which?: Which; accounts?: number; check?: CheckedMailbox["check"]; opens?: boolean; opened?: BackgroundDeps["opened"]; posted?: BackgroundDeps["posted"]; wall?: number } = {}) {
  const order: string[] = [];
  const port = { schedule: vi.fn(async (_s: number) => void order.push("schedule")), cancel: vi.fn(() => void order.push("cancel")), refreshDone: vi.fn((_id: number, _ok: boolean) => void order.push("done")) };
  const state = { active: o.active ?? false, which: o.which ?? ("mail" as Which) };
  const mailbox: CheckedMailbox = { hasAccounts: async () => (o.accounts ?? 1) > 0, check: vi.fn(o.check ?? (async () => (order.push("check"), { finished: true }))) };
  const deps: BackgroundDeps = {
    active: () => state.active,
    which: () => state.which,
    boot: vi.fn(),
    opened: o.opened ?? (async () => (o.opens === false ? null : { which: state.which, mailbox })),
    posted: vi.fn(o.posted ?? (async () => (order.push("posted"), true))),
    alerts: vi.fn(async () => (order.push("alerts"), true)),
    now: () => 1000,
    // iOS granted the refresh at 50_000 on the wall clock (`refresh` below)
    wall: () => o.wall ?? 50_000,
  };
  return { port, deps, mailbox, state, order, checks: backgroundChecks(port, deps) };
}

const granted = (id: number) => ({ id, at: 50_000 });

describe("plan 381 §6: a background check", () => {
  it("a cold refresh opens yours, checks for 25 s, ends the task once what it said is posted; the next was asked for first", async () => {
    const t = setup();
    await t.checks.refresh(granted(1));
    expect(t.deps.boot).toHaveBeenCalled();
    expect(t.mailbox.check).toHaveBeenCalledWith(1000 + CHECK_MS, expect.any(AbortSignal));
    expect(t.port.refreshDone).toHaveBeenCalledWith(1, true);
    expect(t.port.schedule).toHaveBeenCalledWith(REFRESH_EVERY_S);
    // Astra's review, 2 and 11: asked for before anything can stop the check; done only once iOS has the notices
    // plan 475 stage 5: the Calendar's alerts as the check left the calendar are iOS's before it ends (Astra's
    // verification of the phone tab's fixes, #6: a cold launch never went behind other apps to hand them)
    expect(t.order).toEqual(["schedule", "check", "alerts", "posted", "done"]);
    expect(t.deps.alerts).toHaveBeenCalledWith(CHECK_MS);
  });

  it("Astra's review, 2: the next is asked for even when the open fails or the check throws", async () => {
    const failed = setup({ opens: false });
    await failed.checks.refresh(granted(1));
    expect(failed.port.schedule).toHaveBeenCalledWith(REFRESH_EVERY_S);
    expect(failed.port.cancel).not.toHaveBeenCalled();
    const thrown = setup({ check: async () => { throw new Error("broken"); } });
    await thrown.checks.refresh(granted(1));
    expect(thrown.port.schedule).toHaveBeenCalledWith(REFRESH_EVERY_S);
    expect(thrown.port.refreshDone).toHaveBeenCalledWith(1, false);
    // yours with no account: the one asked for is taken back
    const empty = setup({ accounts: 0 });
    await empty.checks.refresh(granted(1));
    expect(empty.order).toEqual(["schedule", "cancel", "done"]);
    expect(empty.mailbox.check).not.toHaveBeenCalled();
  });

  it("Astra's review, 6: the check's time counts from iOS's grant, and an expiry while the mailbox opens starts no check", async () => {
    // JS heard of it 6 s after iOS granted it (a headless start)
    const late = setup({ wall: 56_000 });
    await late.checks.refresh(granted(1));
    expect(late.mailbox.check).toHaveBeenCalledWith(1000 + CHECK_MS - 6000, expect.any(AbortSignal));

    let open!: () => void;
    const opening = new Promise<void>((r) => (open = r));
    const t = setup({ opened: async () => (await opening, { which: "mail", mailbox: t.mailbox }) });
    const running = t.checks.refresh(granted(1));
    await vi.waitFor(() => expect(t.port.schedule).toHaveBeenCalled());
    t.checks.expired(1);
    open();
    await running;
    expect(t.mailbox.check).not.toHaveBeenCalled();
    expect(t.port.refreshDone).not.toHaveBeenCalled();
  });

  it("Astra's review, 6: an expiry during the check aborts its waits", async () => {
    let signal: AbortSignal | null = null;
    const t = setup({ check: (_until, s) => ((signal = s), new Promise((r) => s.addEventListener("abort", () => r({ finished: false })))) });
    const running = t.checks.refresh(granted(1));
    await vi.waitFor(() => expect(signal).not.toBeNull());
    t.checks.expired(1);
    await running;
    expect(signal!.aborted).toBe(true);
    // (iOS ended the task: nothing more is handed)
    expect(t.deps.alerts).not.toHaveBeenCalled();
  });

  it("Astra's review, 11: a check whose notices iOS didn't take in time isn't a finished one", async () => {
    const t = setup({ posted: async () => false });
    await t.checks.refresh(granted(1));
    expect(t.port.refreshDone).toHaveBeenCalledWith(1, false);
  });

  it("a check cut short says so", async () => {
    const t = setup({ check: async () => ({ finished: false }) });
    await t.checks.refresh(granted(1));
    expect(t.port.refreshDone).toHaveBeenCalledWith(1, false);
  });

  it("in front, or while one runs, a refresh ends at once", async () => {
    const front = setup({ active: true });
    await front.checks.refresh(granted(1));
    expect(front.mailbox.check).not.toHaveBeenCalled();
    expect(front.port.refreshDone).toHaveBeenCalledWith(1, true);

    let release!: () => void;
    const t = setup({ check: () => new Promise((r) => (release = () => r({ finished: true }))) });
    const first = t.checks.refresh(granted(1));
    await vi.waitFor(() => expect(t.mailbox.check).toHaveBeenCalledOnce());
    await t.checks.refresh(granted(2));
    expect(t.port.refreshDone).toHaveBeenCalledWith(2, true);
    release();
    await first;
    expect(t.mailbox.check).toHaveBeenCalledOnce();
  });

  it("the sample mail checks nothing and asks for nothing more; a mailbox that didn't open ends the task", async () => {
    const demo = setup({ which: "demo" });
    await demo.checks.refresh(granted(1));
    expect(demo.deps.boot).not.toHaveBeenCalled();
    expect(demo.port.cancel).toHaveBeenCalled();
    expect(demo.port.refreshDone).toHaveBeenCalledWith(1, false);

    const failed = setup({ opens: false });
    await failed.checks.refresh(granted(1));
    expect(failed.port.refreshDone).toHaveBeenCalledWith(1, false);
  });

  it("an expiry ended the task natively: it isn't ended twice", async () => {
    let release!: () => void;
    const t = setup({ check: () => new Promise((r) => (release = () => r({ finished: false }))) });
    const running = t.checks.refresh(granted(1));
    await vi.waitFor(() => expect(t.mailbox.check).toHaveBeenCalled());
    t.checks.expired(1);
    release();
    await running;
    expect(t.port.refreshDone).not.toHaveBeenCalled();
    // and the next is still asked for
    expect(t.port.schedule).toHaveBeenCalled();
  });

  it("leaving the screen asks for a check only for yours with an account", async () => {
    const yours = setup();
    await yours.checks.left();
    expect(yours.port.schedule).toHaveBeenCalledWith(REFRESH_EVERY_S);

    const empty = setup({ accounts: 0 });
    await empty.checks.left();
    expect(empty.port.schedule).not.toHaveBeenCalled();
    expect(empty.port.cancel).toHaveBeenCalled();

    const demo = setup({ which: "demo" });
    await demo.checks.left();
    expect(demo.port.cancel).toHaveBeenCalled();
    expect(demo.port.schedule).not.toHaveBeenCalled();
  });
});

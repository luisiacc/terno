import { describe, expect, it, vi } from "vitest";
import { backgroundChecks, CHECK_MS, type BackgroundDeps, type CheckedMailbox } from "./background";
import type { Which } from "./mailbox";

/** Plan 381 §6: the phone's checks behind other apps, against fakes of the module's port and the mailbox. */

function setup(o: { active?: boolean; which?: Which; accounts?: number; check?: CheckedMailbox["check"]; opens?: boolean; opened?: BackgroundDeps["opened"]; posted?: BackgroundDeps["posted"]; wall?: number } = {}) {
  const order: string[] = [];
  const state = { active: o.active ?? false, which: o.which ?? ("mail" as Which), client: {}, pending: null as number | null };
  // iOS replaces the one pending request on submission and consumes it when granting a refresh.
  const port = {
    schedule: vi.fn(async (seconds: number) => {
      order.push("schedule");
      state.pending = seconds;
    }),
    cancel: vi.fn(() => {
      order.push("cancel");
      state.pending = null;
    }),
    refreshDone: vi.fn((_id: number, _ok: boolean) => void order.push("done")),
  };
  const mailbox: CheckedMailbox = { hasAccounts: async () => (o.accounts ?? 1) > 0, check: vi.fn(o.check ?? (async () => (order.push("check"), { finished: true }))) };
  const deps: BackgroundDeps = {
    active: () => state.active,
    which: () => state.which,
    client: () => state.client,
    boot: vi.fn(),
    opened: o.opened ?? (async () => (o.opens === false ? null : { which: state.which, mailbox })),
    posted: vi.fn(o.posted ?? (async () => (order.push("posted"), true))),
    alerts: vi.fn(async () => (order.push("alerts"), true)),
    now: () => 1000,
    // iOS granted the refresh at 50_000 on the wall clock (`refresh` below)
    wall: () => o.wall ?? 50_000,
  };
  const checks = backgroundChecks(port, deps);
  const grant = (id: number) => {
    state.pending = null;
    return checks.refresh({ id, at: 50_000 });
  };
  return { port, deps, mailbox, state, order, checks, grant };
}

describe("plan 381 §6: a background check", () => {
  it("a cold refresh opens yours, checks for 25 s, ends the task once what it said is posted; the next was asked for first", async () => {
    const t = setup();
    await t.grant(1);
    expect(t.deps.boot).toHaveBeenCalled();
    expect(t.mailbox.check).toHaveBeenCalledWith(1000 + CHECK_MS, expect.any(AbortSignal));
    expect(t.port.refreshDone).toHaveBeenCalledWith(1, true);
    expect(t.port.schedule).toHaveBeenCalledWith(0);
    // Astra's review, 2 and 11: asked for before anything can stop the check; done only once iOS has the notices
    // plan 475 stage 5: the Calendar's alerts as the check left the calendar are iOS's before it ends (Astra's
    // verification of the phone tab's fixes, #6: a cold launch never went behind other apps to hand them)
    expect(t.order).toEqual(["schedule", "check", "alerts", "posted", "done"]);
    expect(t.deps.alerts).toHaveBeenCalledWith(CHECK_MS);
  });

  it("Astra's review, 2: the next is asked for even when the open fails or the check throws", async () => {
    const failed = setup({ opens: false });
    await failed.grant(1);
    expect(failed.port.schedule).toHaveBeenCalledWith(0);
    expect(failed.port.cancel).not.toHaveBeenCalled();
    const thrown = setup({ check: async () => { throw new Error("broken"); } });
    await thrown.grant(1);
    expect(thrown.port.schedule).toHaveBeenCalledWith(0);
    expect(thrown.port.refreshDone).toHaveBeenCalledWith(1, false);
    // yours with no account: the one asked for is taken back
    const empty = setup({ accounts: 0 });
    await empty.grant(1);
    expect(empty.order).toEqual(["schedule", "cancel", "done"]);
    expect(empty.mailbox.check).not.toHaveBeenCalled();
  });

  it("Astra's review, 6: the check's time counts from iOS's grant, and an expiry while the mailbox opens starts no check", async () => {
    // JS heard of it 6 s after iOS granted it (a headless start)
    const late = setup({ wall: 56_000 });
    await late.grant(1);
    expect(late.mailbox.check).toHaveBeenCalledWith(1000 + CHECK_MS - 6000, expect.any(AbortSignal));

    let open!: () => void;
    const opening = new Promise<void>((r) => (open = r));
    const t = setup({ opened: async () => (await opening, { which: "mail", mailbox: t.mailbox }) });
    const running = t.grant(1);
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
    const running = t.grant(1);
    await vi.waitFor(() => expect(signal).not.toBeNull());
    t.checks.expired(1);
    await running;
    expect(signal!.aborted).toBe(true);
    // (iOS ended the task: nothing more is handed)
    expect(t.deps.alerts).not.toHaveBeenCalled();
  });

  it("Astra's review, 11: a check whose notices iOS didn't take in time isn't a finished one", async () => {
    const t = setup({ posted: async () => false });
    await t.grant(1);
    expect(t.port.refreshDone).toHaveBeenCalledWith(1, false);
  });

  it("a check cut short says so", async () => {
    const t = setup({ check: async () => ({ finished: false }) });
    await t.grant(1);
    expect(t.port.refreshDone).toHaveBeenCalledWith(1, false);
  });

  it("in front the engine checks already, a replacement grant renews without a second pass", async () => {
    const front = setup({ active: true });
    await front.grant(1);
    expect(front.mailbox.check).not.toHaveBeenCalled();
    expect(front.port.refreshDone).toHaveBeenCalledWith(1, true);

    let release!: () => void;
    const t = setup({ check: () => new Promise((r) => (release = () => r({ finished: true }))) });
    const first = t.grant(1);
    await vi.waitFor(() => expect(t.mailbox.check).toHaveBeenCalledOnce());
    await t.grant(2);
    expect(t.port.refreshDone).toHaveBeenCalledWith(2, true);
    expect(t.state.pending).toBe(0);
    expect(vi.mocked(t.mailbox.check).mock.calls[0]![1].aborted).toBe(true);
    release();
    await first;
    expect(t.port.refreshDone).toHaveBeenCalledOnce();
    expect(t.mailbox.check).toHaveBeenCalledOnce();
  });

  it("the sample mail checks nothing and asks for nothing more; a mailbox that didn't open ends the task", async () => {
    const demo = setup({ which: "demo" });
    await demo.grant(1);
    expect(demo.deps.boot).not.toHaveBeenCalled();
    expect(demo.port.cancel).toHaveBeenCalled();
    expect(demo.port.refreshDone).toHaveBeenCalledWith(1, false);

    const failed = setup({ opens: false });
    await failed.grant(1);
    expect(failed.port.refreshDone).toHaveBeenCalledWith(1, false);
  });

  it("an expiry ended the task natively: it isn't ended twice", async () => {
    let release!: () => void;
    const t = setup({ check: () => new Promise((r) => (release = () => r({ finished: false }))) });
    const running = t.grant(1);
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
    expect(yours.port.schedule).toHaveBeenCalledWith(0);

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

describe("plan 489: the next iOS mail check", () => {
  it("stays eligible on every leave and on consecutive grants", async () => {
    const t = setup();
    await t.checks.left();
    await t.checks.left();
    await t.grant(1);
    await t.grant(2);
    expect(t.port.schedule.mock.calls).toEqual([[0], [0], [0], [0]]);
    expect(t.mailbox.check).toHaveBeenCalledTimes(2);
  });

  it("keeps the pending check when the mailbox or its account list couldn't be read on leave", async () => {
    const t = setup();
    await t.checks.left();
    t.deps.opened = async () => null;
    await t.checks.left();
    expect(t.order).toEqual(["schedule"]);

    const unreadable = setup();
    await unreadable.checks.left();
    unreadable.mailbox.hasAccounts = async () => { throw new Error("unavailable"); };
    await unreadable.checks.left();
    expect(unreadable.order).toEqual(["schedule"]);
  });

  it("an unreadable account list fails this grant and leaves the next one in place", async () => {
    const t = setup();
    t.mailbox.hasAccounts = vi.fn().mockRejectedValueOnce(new Error("unavailable")).mockResolvedValue(true);
    await t.grant(1);
    expect(t.order).toEqual(["schedule", "done"]);
    expect(t.state.pending).toBe(0);
    expect(t.port.refreshDone).toHaveBeenCalledWith(1, false);
    await t.grant(2);
    expect(t.mailbox.check).toHaveBeenCalledOnce();
    expect(t.port.refreshDone).toHaveBeenCalledWith(2, true);
  });

  it("a stale account read cannot cancel a new mailbox's check or start work on the old mailbox", async () => {
    const t = setup();
    const read = Promise.withResolvers<boolean>();
    t.mailbox.hasAccounts = vi.fn().mockReturnValueOnce(read.promise).mockResolvedValue(true);
    const leaving = t.checks.left();
    await vi.waitFor(() => expect(t.mailbox.hasAccounts).toHaveBeenCalled());
    t.state.client = {};
    await t.checks.left();
    read.resolve(false);
    await leaving;
    expect(t.state.pending).toBe(0);

    t.mailbox.hasAccounts = async () => {
      t.state.client = {};
      return true;
    };
    await t.grant(1);
    expect(t.mailbox.check).not.toHaveBeenCalled();
    expect(t.port.refreshDone).toHaveBeenCalledWith(1, false);
  });

  it("a switch to the sample mail wins both during account lookup and during native submission", async () => {
    const t = setup();
    t.mailbox.hasAccounts = async () => {
      t.state.which = "demo";
      t.state.client = {};
      return true;
    };
    await t.checks.left();
    expect(t.port.schedule).not.toHaveBeenCalled();

    const late = setup();
    const submitted = Promise.withResolvers<void>();
    late.port.schedule.mockImplementationOnce(async (seconds) => {
      await submitted.promise;
      late.state.pending = seconds;
    });
    const leaving = late.checks.left();
    await vi.waitFor(() => expect(late.port.schedule).toHaveBeenCalled());
    late.state.which = "demo";
    late.checks.cancel();
    submitted.resolve();
    await leaving;
    expect(late.state.pending).toBeNull();
  });

  it("starts no pass after returning to the foreground or running out of grant time", async () => {
    const t = setup();
    t.mailbox.hasAccounts = async () => (t.state.active = true);
    await t.grant(1);
    expect(t.mailbox.check).not.toHaveBeenCalled();
    expect(t.port.refreshDone).toHaveBeenCalledWith(1, true);

    const late = setup({ wall: 50_000 + CHECK_MS });
    await late.grant(1);
    expect(late.deps.boot).not.toHaveBeenCalled();
    expect(late.port.refreshDone).toHaveBeenCalledWith(1, false);
    expect(late.state.pending).toBe(0);

    const slow = setup();
    slow.mailbox.hasAccounts = async () => {
      slow.deps.now = () => 1000 + CHECK_MS;
      return true;
    };
    await slow.grant(1);
    expect(slow.mailbox.check).not.toHaveBeenCalled();
    expect(slow.port.refreshDone).toHaveBeenCalledWith(1, false);
  });

  it("an expiry during renewal starts no open and leaves the next check in place", async () => {
    const t = setup();
    const running = t.grant(1);
    t.checks.expired(1);
    await running;
    expect(t.deps.boot).not.toHaveBeenCalled();
    expect(t.port.refreshDone).not.toHaveBeenCalled();
    expect(t.state.pending).toBe(0);
  });

  it("leaving again during a slow open keeps the grant for the same mailbox", async () => {
    const opened = Promise.withResolvers<void>();
    const t = setup();
    t.deps.opened = vi.fn(async () => {
      await opened.promise;
      return { which: t.state.which, mailbox: t.mailbox };
    });
    const refreshing = t.grant(1);
    await vi.waitFor(() => expect(t.deps.opened).toHaveBeenCalledOnce());
    const leaving = t.checks.left();
    opened.resolve();
    await Promise.all([refreshing, leaving]);
    expect(t.mailbox.check).toHaveBeenCalledOnce();
    expect(t.port.refreshDone.mock.calls).toEqual([[1, true]]);
    expect(t.state.pending).toBe(0);
  });

  it("a replacement grant waits for pending notifications within its own remaining time", async () => {
    const check = Promise.withResolvers<{ finished: boolean }>();
    const posted = Promise.withResolvers<boolean>();
    const t = setup({ check: () => check.promise, posted: () => posted.promise });
    const first = t.grant(1);
    await vi.waitFor(() => expect(t.mailbox.check).toHaveBeenCalledOnce());
    t.deps.wall = () => 54_000;
    const replacement = t.grant(2);
    check.resolve({ finished: false });
    await first;
    await vi.waitFor(() => expect(t.deps.posted).toHaveBeenCalledWith(CHECK_MS - 4000));
    expect(t.port.refreshDone).not.toHaveBeenCalled();
    posted.resolve(false);
    await replacement;
    expect(t.port.refreshDone.mock.calls).toEqual([[2, false]]);
    expect(t.mailbox.check).toHaveBeenCalledOnce();
    expect(t.state.pending).toBe(0);
  });

  it("a refused submission still uses this grant, but fails a replacement doing only renewal", async () => {
    const t = setup();
    t.port.schedule.mockRejectedValue(new Error("unavailable"));
    await t.grant(1);
    expect(t.mailbox.check).toHaveBeenCalledOnce();
    expect(t.port.refreshDone).toHaveBeenCalledWith(1, true);

    const pending = Promise.withResolvers<{ finished: boolean }>();
    const busy = setup({ check: () => pending.promise });
    const first = busy.grant(1);
    await vi.waitFor(() => expect(busy.mailbox.check).toHaveBeenCalled());
    busy.port.schedule.mockRejectedValueOnce(new Error("unavailable"));
    await busy.grant(2);
    pending.resolve({ finished: false });
    await first;
    expect(busy.port.refreshDone.mock.calls).toEqual([[2, false]]);
  });
});

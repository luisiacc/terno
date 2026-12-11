import { describe, expect, it, vi } from "vitest";
import { backgroundChecks, CHECK_MS, REFRESH_EVERY_S, type BackgroundDeps, type CheckedMailbox } from "./background";
import type { Which } from "./mailbox";

/** Plan 381 §6: the phone's checks behind other apps, against fakes of the module's port and the mailbox. */

function setup(o: { active?: boolean; which?: Which; accounts?: number; check?: CheckedMailbox["check"]; opens?: boolean } = {}) {
  const port = { schedule: vi.fn(async (_s: number) => {}), cancel: vi.fn(), refreshDone: vi.fn() };
  const state = { active: o.active ?? false, which: o.which ?? ("mail" as Which) };
  const mailbox: CheckedMailbox = { hasAccounts: async () => (o.accounts ?? 1) > 0, check: vi.fn(o.check ?? (async () => ({ finished: true }))) };
  const deps: BackgroundDeps = {
    active: () => state.active,
    which: () => state.which,
    boot: vi.fn(),
    opened: async () => (o.opens === false ? null : { which: state.which, mailbox }),
    now: () => 1000,
  };
  return { port, deps, mailbox, state, checks: backgroundChecks(port, deps) };
}

describe("plan 381 §6: a background check", () => {
  it("a cold refresh opens yours, checks for 25 s, ends the task and asks for the next", async () => {
    const t = setup();
    await t.checks.refresh(1);
    expect(t.deps.boot).toHaveBeenCalled();
    expect(t.mailbox.check).toHaveBeenCalledWith(1000 + CHECK_MS);
    expect(t.port.refreshDone).toHaveBeenCalledWith(1, true);
    expect(t.port.schedule).toHaveBeenCalledWith(REFRESH_EVERY_S);
  });

  it("a check cut short says so", async () => {
    const t = setup({ check: async () => ({ finished: false }) });
    await t.checks.refresh(1);
    expect(t.port.refreshDone).toHaveBeenCalledWith(1, false);
  });

  it("in front, or while one runs, a refresh ends at once", async () => {
    const front = setup({ active: true });
    await front.checks.refresh(1);
    expect(front.mailbox.check).not.toHaveBeenCalled();
    expect(front.port.refreshDone).toHaveBeenCalledWith(1, true);

    let release!: () => void;
    const t = setup({ check: () => new Promise((r) => (release = () => r({ finished: true }))) });
    const first = t.checks.refresh(1);
    await vi.waitFor(() => expect(t.mailbox.check).toHaveBeenCalledOnce());
    await t.checks.refresh(2);
    expect(t.port.refreshDone).toHaveBeenCalledWith(2, true);
    release();
    await first;
    expect(t.mailbox.check).toHaveBeenCalledOnce();
  });

  it("the sample mail checks nothing and asks for nothing more; a mailbox that didn't open ends the task", async () => {
    const demo = setup({ which: "demo" });
    await demo.checks.refresh(1);
    expect(demo.deps.boot).not.toHaveBeenCalled();
    expect(demo.port.cancel).toHaveBeenCalled();
    expect(demo.port.refreshDone).toHaveBeenCalledWith(1, false);

    const failed = setup({ opens: false });
    await failed.checks.refresh(1);
    expect(failed.port.refreshDone).toHaveBeenCalledWith(1, false);
  });

  it("an expiry ended the task natively: it isn't ended twice", async () => {
    let release!: () => void;
    const t = setup({ check: () => new Promise((r) => (release = () => r({ finished: false }))) });
    const running = t.checks.refresh(1);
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

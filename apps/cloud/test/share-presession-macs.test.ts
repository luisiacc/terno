/**
 * Plan 320, the one-code design (A), on real backends against the real Worker: a Mac without the Pro mailbox and signed
 * in to nothing types the 8 digits a member shows and is signed in and synced; the email code instead joins through the
 * same join (the shown code still works); a quit before the session resumes it and settles as a member.
 */
import { cleanup } from "@terno/backend/sync-testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { startWorker, type Harness } from "./harness";
import { email, objectSql } from "./share-kit";
import { cloudMac, pair, type Mac } from "./share-macs";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterEach(cleanup);
afterAll(() => h.dispose());

const SLOW = { timeout: 20_000 };

/** a Pro account set up for syncing: O (bought there) and N, members, and a note of O's */
async function account(tag: string): Promise<{ address: string; O: Mac; N: Mac }> {
  const address = email(tag);
  const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, notes: { density: "compact" } });
  const N = await cloudMac(h, { email: address, name: "Air", store: "idb" });
  await pair(O, N);
  return { address, O, N };
}

/** the code a member shows for C's join, by itself, once knocked (the sign-in mail would) */
async function shownCode(...members: Mac[]): Promise<string> {
  let code: string | null = null;
  await vi.waitFor(() => {
    for (const m of members) m.devices.knock({ wait: false });
    const p = members.map((m) => m.last().pairing).find((x) => x?.role === "opener" && x.phase === "showing" && x.code);
    expect(p).toBeTruthy();
    // its prompt says it signs a device in, and when it asked
    expect(p).toMatchObject({ signIn: true });
    expect(p!.asked).toBeGreaterThan(Date.now() - 60_000);
    code = p!.code;
  }, SLOW);
  return code!;
}

describe("plan 320, the one-code design (A)", () => {
  it("C, without the Pro mailbox and signed in to nothing, types the 8 digits a member shows: signed in, a member, synced", async () => {
    const { address, O, N } = await account("one-code");
    const C = await cloudMac(h, { email: address, name: "Mini", store: "sqlite", mailbox: null, signedOut: true });
    expect(C.last().status).toBe("signedOut");
    await C.askCode(address);
    const code = await shownCode(O, N);
    expect(code).toMatch(/^\d{8}$/);
    await C.devices.signInWithCode(code);
    expect(C.session).not.toBeNull();
    expect(C.accountIdNow).toBe(O.accountId);
    expect(C.last()).toMatchObject({ status: "paired", pairing: { role: "joiner", phase: "added" } });
    // O's note came across; C's own record is up, so O names it
    await vi.waitFor(async () => {
      await C.devices.records()?.pull();
      expect(C.notes.table.get("density")).toBe("compact");
    }, SLOW);
    await vi.waitFor(async () => {
      await O.devices.records()?.pull();
      expect((await O.devices.state()).devices.find((d) => d.installId === C.id)?.name).toBe("Mini");
    }, SLOW);
    // nothing of the join is left; the grant stays only for a retried exchange
    expect(await objectSql(h, O.accountId, "SELECT id FROM joins")).toEqual([]);
    expect(await objectSql(h, O.accountId, "SELECT COUNT(*) AS n FROM devices")).toEqual([{ n: 3 }]);
  }, 60_000);

  it("the email code instead: the Joiner takes the same join, and the code a member already shows still works", async () => {
    const { address, O, N } = await account("one-code-email");
    const C = await cloudMac(h, { email: address, name: "Mini", store: "idb", mailbox: null, signedOut: true });
    await C.askCode(address);
    const code = await shownCode(O, N);
    const [join] = await objectSql(h, O.accountId, "SELECT id FROM joins");
    await C.verifyEmailCode(address);
    await vi.waitFor(() => expect(C.last().joining).toMatchObject({ phase: "code", codeShowing: true }), SLOW);
    // the same join, verified now (a day's life), not a second one
    expect(await objectSql(h, O.accountId, "SELECT id, json ->> '$.pre' AS pre FROM joins")).toEqual([{ id: join!.id, pre: null }]);
    await C.devices.enterCode(code);
    expect(C.last().status).toBe("paired");
  }, 60_000);

  it("a quit after the commit, before the session: the session is asked for again, and it settles as a member with its record up", async () => {
    const { address, O, N } = await account("one-code-quit");
    const C = await cloudMac(h, { email: address, name: "Mini", store: "sqlite", mailbox: null, signedOut: true, deviceFaults: { loseSession: 1 } });
    await C.askCode(address);
    const code = await shownCode(O, N);
    await expect(C.devices.signInWithCode(code)).rejects.toThrow();
    expect(C.session).toBeNull();
    // the next start: Pro asks for the session again (the same token: the same success), then Devices settles
    const again = C.again();
    await again.devices.start();
    await C.resumeDevice();
    await vi.waitFor(() => expect(again.last().status).toBe("paired"), SLOW);
    await vi.waitFor(async () => {
      await O.devices.records()?.pull();
      expect((await O.devices.state()).devices.find((d) => d.installId === C.id)?.name).toBe("Mini");
    }, SLOW);
  }, 60_000);

  it("the Codex review, 7: a verified join takes the place of a sign-in code a member is showing", async () => {
    const { address, O } = await account("one-code-yield");
    const C = await cloudMac(h, { email: address, name: "Mini", store: "sqlite", mailbox: null, signedOut: true });
    await C.askCode(address);
    await shownCode(O);
    const D = await cloudMac(h, { email: address, name: "Desk", store: "idb", mailbox: null });
    await D.devices.signedIn();
    await vi.waitFor(() => {
      O.devices.knock({ wait: false });
      const p = O.last().pairing;
      expect(p).toMatchObject({ role: "opener", phase: "showing" });
      expect(p!.signIn).toBeUndefined();
    }, SLOW);
    await D.devices.enterCode(O.last().pairing!.code!);
    expect(D.last().status).toBe("paired");
  }, 60_000);
});

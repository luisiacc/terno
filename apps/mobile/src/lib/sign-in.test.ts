import type { RpcLike } from "@terno/client/rpc";
import { RpcError } from "@terno/core/rpc";
import { describe, expect, it, vi } from "vitest";
import { connectAccount, landsOnMail, removeAccount, welcomeShown } from "./sign-in";

vi.mock("../host/sign-in-sheet", () => ({ SIGN_IN_CLOSED: "mobile.signIn.closed" }));

const rpcAnswering = (answer: () => Promise<unknown>) => {
  const call = vi.fn(answer);
  return { rpc: { call } as unknown as RpcLike, call };
};

describe("plan 379 §2: connecting from the phone", () => {
  it("connects with the method's call, or signs an account in again", async () => {
    const account = { id: 3, email: "ana@example.com" };
    const { rpc, call } = rpcAnswering(async () => account);
    expect(await connectAccount(rpc, "google")).toEqual({ kind: "connected", account });
    expect(await connectAccount(rpc, "microsoft")).toEqual({ kind: "connected", account });
    expect(await connectAccount(rpc, "google", 3)).toEqual({ kind: "connected", account });
    expect(call.mock.calls.map((c) => c[0])).toEqual(["accounts.connectGmail", "accounts.connectMicrosoft", "accounts.reconnect"]);
    expect(call.mock.calls[2]![1]).toEqual({ id: 3 });
  });

  it("says nothing when the person closed the sheet; anything else in words", async () => {
    const closed = rpcAnswering(async () => {
      throw new RpcError("BAD_REQUEST", "You closed the sign-in before it finished.", undefined, { i18n: { key: "mobile.signIn.closed" } });
    });
    expect(await connectAccount(closed.rpc, "google")).toEqual({ kind: "closed" });
    const refused = rpcAnswering(async () => {
      throw new RpcError("BAD_REQUEST", "Google didn't allow access.");
    });
    expect(await connectAccount(refused.rpc, "google")).toEqual({ kind: "failed", error: { message: "Google didn't allow access." } });
  });
});

describe("welcomeShown", () => {
  it("only for your own mailbox, booted, with no account", () => {
    expect(welcomeShown("mail", [])).toBe(true);
    expect(welcomeShown("mail", null)).toBe(false);
    expect(welcomeShown("mail", [{}])).toBe(false);
    expect(welcomeShown("demo", [])).toBe(false);
  });
});

describe("plan 379 §6: removing an account", () => {
  it("says when Google couldn't be told, so the person withdraws access there (Astra's review)", async () => {
    expect(await removeAccount(rpcAnswering(async () => ({ ok: true, google: "failed" })).rpc, 3)).toEqual({ kind: "removed", googleFailed: true });
    expect(await removeAccount(rpcAnswering(async () => ({ ok: true, google: "revoked" })).rpc, 3)).toEqual({ kind: "removed", googleFailed: false });
    expect(await removeAccount(rpcAnswering(async () => ({ ok: true })).rpc, 3)).toEqual({ kind: "removed", googleFailed: false });
    const failed = await removeAccount(rpcAnswering(async () => { throw new RpcError("BAD_REQUEST", "busy"); }).rpc, 3);
    expect(failed.kind).toBe("failed");
  });
});

describe("plan 379 §2: landing on Mail after Welcome's sign-in", () => {
  it("waits for both the sign-in's answer and the account, in either order (Astra's review)", () => {
    // the accounts' event first: the tabs are back, but no sign-in asked to land yet
    expect(landsOnMail(false, false, [{}])).toBe(false);
    // then the answer: it lands now, without waiting for another accounts event
    expect(landsOnMail(true, false, [{}])).toBe(true);
    // the answer first: it waits for the account
    expect(landsOnMail(true, true, [])).toBe(false);
    expect(landsOnMail(true, false, null)).toBe(false);
  });
});

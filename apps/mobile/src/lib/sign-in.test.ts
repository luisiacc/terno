import type { RpcLike } from "@terno/client/rpc";
import { RpcError } from "@terno/core/rpc";
import { describe, expect, it, vi } from "vitest";
import { connectAccount, welcomeShown } from "./sign-in";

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

import { describe, expect, it, vi } from "vitest";
import { mobileRegistry } from "./mobile";
import type { CodeReceiver, OpenCodeReceiver } from "./oauth-receiver";

/** A receiver whose sheet is still opening until the test lets it, and that counts its closes. */
function slowReceiver() {
  let release!: (r: CodeReceiver) => void;
  const close = vi.fn(async () => {});
  const receiver: OpenCodeReceiver = () => new Promise<CodeReceiver>((r) => (release = r));
  return { receiver, close, open: () => release({ code: new Promise(() => {}), close }) };
}

const noFetch = (() => Promise.reject(new Error("no network in this test"))) as typeof fetch;

describe("the phone's registry (plan 370)", () => {
  it.each(["gmail", "microsoft"] as const)("a %s sign-in cancelled while its sheet is still opening ends at once, and the sheet that opens late is closed", async (who) => {
    const slow = slowReceiver();
    const registry = mobileRegistry({ receiver: slow.receiver });
    const cancel = new AbortController();
    const signIn = who === "gmail"
      ? registry.connectGmail({ clientId: "client", clientSecret: null, openExternal: async () => {}, signal: cancel.signal, fetch: noFetch })
      : registry.connectMicrosoft!({ clientId: "client", openExternal: async () => {}, signal: cancel.signal, fetch: noFetch });
    const settled = vi.fn();
    signIn.then(settled, settled);
    await new Promise((r) => setTimeout(r, 5));
    cancel.abort();
    await expect(signIn).rejects.toBeTruthy();
    slow.open();
    await vi.waitFor(() => expect(slow.close).toHaveBeenCalledTimes(1));
  });

  it("proves a stored Gmail grant and withdraws a removed account's, like the desktop (Astra #3, #4)", () => {
    const real = mobileRegistry({ receiver: slowReceiver().receiver });
    expect(real.beginGmailRenewal).toBeTypeOf("function");
    expect(real.revokeGoogle).toBeTypeOf("function");
    // a synthetic Google never reaches the real one's revoke endpoint
    const synthetic = mobileRegistry({ receiver: slowReceiver().receiver, gmail: { endpoints: { token: "http://127.0.0.1:1/token" } } });
    expect(synthetic.revokeGoogle).toBeUndefined();
    expect(synthetic.beginGmailRenewal).toBeTypeOf("function");
  });

  it("says IMAP isn't on the phone yet, in the person's words", async () => {
    const registry = mobileRegistry({ receiver: slowReceiver().receiver });
    await expect(registry.verifyImap({} as never, "pw")).rejects.toMatchObject({ i18n: { key: "mobile.provider.imapNotYet" } });
  });
});

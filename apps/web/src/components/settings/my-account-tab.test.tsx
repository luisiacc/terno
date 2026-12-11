// @vitest-environment jsdom
/** Plan 320 §3.4–3.5: My Account's Terno account line, its Sign out (asked first), and the code to the account's address. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
const FREE = { plan: { tier: "free" as const }, offer: { available: true, tiers: [], revision: null }, purchase: { claim: "none" as const, account: null, signInAgain: false, aiConsent: false } };
/** the plan as shown, which Terno's plans read as My Account opens answers with */
let shown: unknown = FREE;
const call = vi.fn(async (method: string, _params?: unknown): Promise<unknown> => (method === "plan.signOut" ? FREE : method === "plan.catalog" ? shown : method === "plan.sendCode" ? { email: "ana@gmail.com" } : { ok: true }));
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {}, connectionVersion: 1 } }));

const { MyAccountTab } = await import("./my-account-tab");
const { useApp } = await import("~/state/app");

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
const q = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
const click = (id: string) => act(async () => q(id)!.click());
const OWNER = { email: "ana@example.com", accountId: 1, verifiedBy: "imap_login", verifiedAt: null } as never;
const PRO = { tier: "pro" as const, renews: true, periodEnd: null, tierId: "pro", name: null, interval: "month" as const };

async function show(purchase: Record<string, unknown>, plan: unknown = PRO) {
  shown = { plan, offer: { available: true, tiers: [], revision: null }, purchase: { claim: "none", aiConsent: true, signInAgain: false, ...purchase } };
  await act(async () => {
    useApp.setState({ plan: shown as never, owner: OWNER, demo: false, devAi: null, accounts: [], settings: { devAi: false } as never });
    root.render(<MyAccountTab />);
  });
}

beforeEach(() => call.mockClear());

describe("plan 320: the Terno account in My Account", () => {
  it("names the account signed in (its mailbox may not be here); Sign out asks first, then leaves it", async () => {
    await show({ account: "ana@gmail.com" });
    expect(q("plan-account")!.textContent).toBe("Signed in to Pro as ana@gmail.com");
    await click("plan-sign-out");
    expect(q("plan-sign-out-confirm")!.textContent).toContain("This Mac stops using Pro until you sign in again. Your mail stays here.");
    expect(call.mock.calls.some(([m]) => m === "plan.signOut")).toBe(false);
    await click("plan-sign-out-confirm-confirm");
    await act(async () => {});
    expect(call.mock.calls.filter(([m]) => m === "plan.signOut")).toHaveLength(1);
    // the plan the backend answered is applied: no account, nothing to sign out of
    expect(useApp.getState().plan.purchase?.account).toBeNull();
    expect(q("plan-sign-out")).toBeNull();
  });

  it("the staging run: signed in as the owner's own address, one card names the account, with Sign out beside Change…", async () => {
    await show({ account: "Ana@Example.com" });
    expect(q("plan-terno-account")).toBeNull();
    expect(q("owner-card")!.textContent).toContain("ana@example.com");
    expect(document.querySelectorAll('[data-testid="plan-sign-out"]')).toHaveLength(1);
    expect(q("owner-card")!.contains(q("plan-sign-out"))).toBe(true);
    await click("plan-sign-out");
    await click("plan-sign-out-confirm-confirm");
    await act(async () => {});
    expect(call.mock.calls.filter(([m]) => m === "plan.signOut")).toHaveLength(1);
  });

  it("asked to sign in again, the code goes to the account's address, not the owner's", async () => {
    await show({ account: "ana@gmail.com", signInAgain: true });
    expect(q("pro-confirm")!.dataset.reason).toBe("again");
    expect(q("pro-confirm-hint")!.textContent).toContain("ana@gmail.com");
    await click("pro-confirm-send");
    expect(call.mock.calls.find(([m]) => m === "plan.sendCode")?.[1]).toEqual({ email: "ana@gmail.com" });
  });

  it("not signed in: no account line; Restore offers another address", async () => {
    await show({ account: null }, { tier: "free" });
    expect(q("plan-terno-account")).toBeNull();
    await click("plan-restore");
    expect(q("pro-confirm-other")).not.toBeNull();
  });
});

describe("plan 372: Pro bought on the iPhone", () => {
  it("says it's managed in Apple's subscriptions, never Creem's page; one bought on terno.app keeps Manage subscription", async () => {
    await show({ account: "ana@gmail.com" }, { ...PRO, store: "apple" });
    expect(q("plan-managed-apple")!.textContent).toBe("Managed in Apple Subscriptions");
    expect(q("plan-manage")).toBeNull();
    await show({ account: "ana@gmail.com" }, { ...PRO, store: "web" });
    expect(q("plan-managed-apple")).toBeNull();
    expect(q("plan-manage")!.textContent).toBe("Manage subscription");
  });
});

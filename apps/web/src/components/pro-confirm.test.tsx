// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Plan 304: the code field watches for the mailbox's code, fills it in and confirms once, and leaves nothing behind.
const watches: { onCode: (code: string) => void; onWatching: (w: boolean) => void; stopped: boolean }[] = [];
const verifyCode = vi.fn(async (_code: string, _email?: string): Promise<string | null> => null);
const sendCode = vi.fn(async (email?: string): Promise<{ email: string; device?: true } | { error: string }> => ({ email: email ?? "ana@example.com", ...(email && email !== "ana@example.com" ? { device: true as const } : {}) }));
const checkPurchase = vi.fn(async (): Promise<string | null> => null);
const deviceCode = vi.fn(async (_code: string): Promise<string | null> => null);
vi.mock("~/lib/pro-account", () => ({
  sendCode: (email?: string) => sendCode(email),
  verifyCode: (code: string, email?: string) => verifyCode(code, email),
  deviceCode: (code: string) => deviceCode(code),
  checkPurchase: () => checkPurchase(),
  watchCode: (onCode: (code: string) => void, onWatching: (w: boolean) => void) => {
    const w = { onCode, onWatching, stopped: false };
    watches.push(w);
    return () => {
      w.stopped = true;
    };
  },
}));
vi.mock("~/lib/pro-offer", () => ({ checkout: async () => null }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const { ProConfirm, ProStarting } = await import("./pro-confirm");
const { getApp, setApp } = await import("~/state/app");

async function mounted(other = false) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProConfirm reason="restore" email="ana@example.com" other={other} />));
  const click = (id: string) => act(async () => (host.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement).click());
  return { host, root, click, field: () => host.querySelector<HTMLInputElement>('[data-testid="pro-confirm-code"]') };
}

beforeEach(() => {
  watches.length = 0;
  verifyCode.mockClear();
  sendCode.mockClear();
  deviceCode.mockClear();
});

describe("plan 304: the code field", () => {
  it("watches only after Send code; the mailbox's code is filled in and confirmed, once", async () => {
    const { host, root, click, field } = await mounted();
    expect(watches).toHaveLength(0);
    await click("pro-confirm-send");
    expect(watches).toHaveLength(1);
    await act(async () => watches[0]!.onWatching(true));
    expect(host.querySelector('[data-testid="pro-confirm-hint"]')!.textContent).toContain("fills it in");
    await act(async () => watches[0]!.onCode("482913"));
    expect(field()!.value).toBe("482913");
    expect(verifyCode.mock.calls).toEqual([["482913", "ana@example.com"]]);
    // a second answer for the same code isn't confirmed again
    await act(async () => watches[0]!.onCode("482913"));
    expect(verifyCode).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    expect(watches[0]!.stopped).toBe(true);
  });

  it("Resend ends the old watch and starts one for the new code; unmounting ends the last", async () => {
    const { root, click } = await mounted();
    await click("pro-confirm-send");
    await click("pro-confirm-resend");
    expect(watches).toHaveLength(2);
    expect(watches[0]!.stopped).toBe(true);
    expect(watches[1]!.stopped).toBe(false);
    await act(async () => root.unmount());
    expect(watches.every((w) => w.stopped)).toBe(true);
  });

  it("Codex review #5: the mailbox's code arriving while a typed one is tried is tried next when that one fails", async () => {
    let finish!: (v: string | null) => void;
    verifyCode.mockImplementationOnce(() => new Promise((r) => (finish = r)));
    const { root, click, field } = await mounted();
    await click("pro-confirm-send");
    await act(async () => {
      const input = field()!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "111222");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("pro-confirm-submit");
    await act(async () => watches[0]!.onCode("333444"));
    // the typed one was wrong
    await act(async () => finish("That code isn't right."));
    expect(verifyCode.mock.calls).toEqual([["111222", "ana@example.com"], ["333444", "ana@example.com"]]);
    expect(field()!.value).toBe("333444");
    await act(async () => root.unmount());
  });

  it("a confirmation already under way isn't doubled by the mailbox's code", async () => {
    let finish!: (v: string | null) => void;
    verifyCode.mockImplementationOnce(() => new Promise((r) => (finish = r)));
    const { root, click, field } = await mounted();
    await click("pro-confirm-send");
    await act(async () => {
      const input = field()!;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "111222");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("pro-confirm-submit");
    await act(async () => watches[0]!.onCode("333444"));
    expect(verifyCode.mock.calls).toEqual([["111222", "ana@example.com"]]);
    // the typed one was right: the mailbox's isn't tried after it
    await act(async () => finish(null));
    expect(verifyCode.mock.calls).toEqual([["111222", "ana@example.com"]]);
    await act(async () => root.unmount());
  });
});

describe("plan 320 §3.4: a Terno account by another address", () => {
  const type = (input: HTMLInputElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("a restore offers another address: typed first, the code sent there and confirmed for it; the owner's is one click back", async () => {
    const { host, root, click, field } = await mounted(true);
    const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    expect(q("pro-confirm-hint")!.textContent).toContain("ana@example.com");
    await click("pro-confirm-other");
    const address = q("pro-confirm-address") as HTMLInputElement;
    expect(address.getAttribute("aria-label")).toBe("Your Terno account’s email");
    // nothing to send until it reads as an address
    expect((q("pro-confirm-send") as HTMLButtonElement).disabled).toBe(true);
    await type(address, "ana@gmail");
    expect((q("pro-confirm-send") as HTMLButtonElement).disabled).toBe(true);
    // back to the owner's, and out again
    await click("pro-confirm-own");
    expect(q("pro-confirm-address")).toBeNull();
    await click("pro-confirm-other");
    await type(q("pro-confirm-address") as HTMLInputElement, " ana@gmail.com ");
    await click("pro-confirm-send");
    expect(sendCode.mock.calls).toEqual([["ana@gmail.com"]]);
    expect(q("pro-confirm-hint")!.textContent).toContain("Terno emailed to ana@gmail.com");
    await act(async () => watches[0]!.onCode("482913"));
    expect(field()!.value).toBe("482913");
    expect(verifyCode.mock.calls).toEqual([["482913", "ana@gmail.com"]]);
    await act(async () => root.unmount());
  });

  it("the one-code design (A): after a code to another address, the 8 digits another device shows sign in too; the two are told apart by their count, never tried as each other", async () => {
    const { host, root, click, field } = await mounted(true);
    const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    await click("pro-confirm-other");
    await type(q("pro-confirm-address") as HTMLInputElement, "ana@gmail.com");
    await click("pro-confirm-send");
    // where the code is, said first: the other device
    expect(q("pro-confirm-other-device")!.textContent).toBe("Now go to your other device and open Terno there.");
    expect(q("pro-confirm-hint")!.textContent).toBe("It shows an 8-digit code: type it below. No other device at hand? Type the 6-digit code Terno emailed to ana@gmail.com instead.");
    expect(field()!.getAttribute("aria-describedby")!.split(" ")).toHaveLength(2);
    expect(field()!.getAttribute("aria-label")).toBe("Code");
    const submit = q("pro-confirm-submit") as HTMLButtonElement;
    // seven digits are neither; eight (pasted, a leading zero kept) go to the device, never the email check
    await type(field()!, "0482 913");
    expect(submit.disabled).toBe(true);
    await type(field()!, "04829135");
    expect(submit.disabled).toBe(false);
    await click("pro-confirm-submit");
    expect(deviceCode.mock.calls).toEqual([["04829135"]]);
    expect(verifyCode).not.toHaveBeenCalled();
    // six go to the email check
    await type(field()!, "482913");
    await click("pro-confirm-submit");
    expect(verifyCode.mock.calls).toEqual([["482913", "ana@gmail.com"]]);
    expect(deviceCode).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });

  it("a send that asked no join (the owner's own address) takes 6 digits only; 8 pasted stay whole and go nowhere (the Codex review, 1)", async () => {
    const { host, root, click, field } = await mounted(true);
    await click("pro-confirm-send");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field()!, "04829135");
      field()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(field()!.value).toBe("04829135");
    expect((host.querySelector('[data-testid="pro-confirm-submit"]') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => (field()!.closest("form") as HTMLFormElement).requestSubmit());
    expect(verifyCode).not.toHaveBeenCalled();
    expect(deviceCode).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it("a send that asked a join takes 8 digits even when no other address was typed (a sign in again)", async () => {
    sendCode.mockImplementationOnce(async () => ({ email: "leo@gmail.com", device: true }));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<ProConfirm reason="again" email="leo@gmail.com" />));
    await act(async () => (host.querySelector('[data-testid="pro-confirm-send"]') as HTMLButtonElement).click());
    const input = host.querySelector<HTMLInputElement>('[data-testid="pro-confirm-code"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "04829135");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => (host.querySelector('[data-testid="pro-confirm-submit"]') as HTMLButtonElement).click());
    expect(deviceCode.mock.calls).toEqual([["04829135"]]);
    expect(verifyCode).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it("isn't offered where the address is known (Pro asking again)", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<ProConfirm reason="again" email="ana@gmail.com" />));
    expect(host.querySelector('[data-testid="pro-confirm-other"]')).toBeNull();
    expect(host.querySelector('[data-testid="pro-confirm-hint"]')!.textContent).toContain("ana@gmail.com");
    await act(async () => (host.querySelector('[data-testid="pro-confirm-send"]') as HTMLButtonElement).click());
    // sent to the account's address the hint names, never the backend's default (the owner's)
    expect(sendCode.mock.calls).toEqual([["ana@gmail.com"]]);
    await act(async () => root.unmount());
  });
});

describe("plan 344: a paid purchase starts by itself", () => {
  const render = async (needsAccount: boolean) => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<ProStarting needsAccount={needsAccount} />));
    return { host, root, q: (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`) };
  };

  it("with an email account: started as it shows, no code asked; a failure says why, and Try again starts it again", async () => {
    checkPurchase.mockClear();
    checkPurchase.mockResolvedValueOnce("Terno’s server can’t be reached just now.");
    const { host, root, q } = await render(false);
    expect(checkPurchase).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Starting Pro…");
    expect(host.textContent).not.toMatch(/code/i);
    expect(q("plan-starting")!.querySelector('[role="alert"]')!.textContent).toContain("can’t be reached");
    await act(async () => q("plan-starting-retry")!.click());
    expect(checkPurchase).toHaveBeenCalledTimes(2);
    expect(q("plan-starting")!.querySelector('[role="alert"]')).toBeNull();
    expect(q("plan-starting-retry")).toBeNull();
    await act(async () => root.unmount());
  });

  it("without one: says so, asks nothing of the server, and Add account opens the dialog", async () => {
    checkPurchase.mockClear();
    const { root, q } = await render(true);
    expect(checkPurchase).not.toHaveBeenCalled();
    expect(q("plan-starting-no-owner")!.textContent).toContain("Connect an email account");
    await act(async () => q("plan-starting-add-account")!.click());
    expect(getApp().dialog).toBe("addAccount");
    setApp({ dialog: null });
    await act(async () => root.unmount());
  });
});

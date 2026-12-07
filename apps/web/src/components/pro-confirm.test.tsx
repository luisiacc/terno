// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Plan 304: the code field watches for the mailbox's code, fills it in and confirms once, and leaves nothing behind.
const watches: { onCode: (code: string) => void; onWatching: (w: boolean) => void; stopped: boolean }[] = [];
const verifyCode = vi.fn(async (_code: string): Promise<string | null> => null);
const checkPurchase = vi.fn(async (): Promise<string | null> => null);
vi.mock("~/lib/pro-account", () => ({
  sendCode: async () => ({ email: "ana@example.com" }),
  verifyCode: (code: string) => verifyCode(code),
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

async function mounted() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProConfirm reason="restore" email="ana@example.com" />));
  const click = (id: string) => act(async () => (host.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement).click());
  return { host, root, click, field: () => host.querySelector<HTMLInputElement>('[data-testid="pro-confirm-code"]') };
}

beforeEach(() => {
  watches.length = 0;
  verifyCode.mockClear();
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
    expect(verifyCode.mock.calls).toEqual([["482913"]]);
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
    expect(verifyCode.mock.calls).toEqual([["111222"], ["333444"]]);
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
    expect(verifyCode.mock.calls).toEqual([["111222"]]);
    // the typed one was right: the mailbox's isn't tried after it
    await act(async () => finish(null));
    expect(verifyCode.mock.calls).toEqual([["111222"]]);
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

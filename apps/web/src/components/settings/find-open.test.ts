// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getApp, setApp } from "~/state/app";
import { endFind, openFound } from "./find-open";
import type { FindTarget } from "./search-index";

/** Plan 203 (Codex code review): opening a result waits for what's still loading, and stands down when the person goes elsewhere. */
vi.mock("./writing-style", () => ({ leaveStyleEditors: (then: () => void) => then() }));

let pane: HTMLDivElement;
const target = (over: Partial<FindTarget>): FindTarget => ({ id: "ai.instructions", tab: "ai", page: null, scope: null, under: null, ...over }) as FindTarget;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  Element.prototype.scrollIntoView = vi.fn();
  pane = document.createElement("div");
  pane.dataset.testid = "settings-scroller";
  document.body.append(pane);
  setApp({ dialog: "settings", settingsTab: "general", settingsAccount: null });
});
afterEach(() => {
  endFind();
  pane.remove();
  vi.useRealTimers();
});

describe("openFound", () => {
  it("doesn't open a row in a group still loading; once it has loaded, the row that's there", async () => {
    // drafting's preferences unloaded: its details show as if on, then go when the preferences say drafting is off
    pane.innerHTML = `<section aria-busy="true"><div data-setting="ai.drafting"><button role="switch">on</button></div><div data-setting="ai.instructions"><textarea></textarea></div></section>`;
    openFound(target({ id: "ai.instructions", under: "ai.drafting" }));
    await vi.advanceTimersByTimeAsync(10);
    expect(pane.querySelector("[data-found]")).toBeNull();
    pane.querySelector("[data-setting='ai.instructions']")!.remove();
    pane.querySelector("section")!.removeAttribute("aria-busy");
    await vi.advanceTimersByTimeAsync(10);
    // not there after all: after the wait, the switch that shows it
    expect(pane.querySelector("[data-found]")).toBeNull();
    await vi.advanceTimersByTimeAsync(1600);
    expect(pane.querySelector("[data-found]")?.getAttribute("data-setting")).toBe("ai.drafting");
  });

  it("tints a row, never a whole group or an account standing in for a row", async () => {
    pane.innerHTML = `<section data-setting="accounts.owner"><h3>Your Terno account</h3><button>Change</button></section><div data-setting-scope="account:3"><input aria-label="Name" value="Work"></div>`;
    openFound(target({ id: "accounts.owner", tab: "accounts" }));
    await vi.advanceTimersByTimeAsync(10);
    expect(pane.querySelector("section")!.scrollIntoView).toHaveBeenCalled();
    expect(pane.querySelector("[data-found]")).toBeNull();
    // A missing account row returns focus to the header without editing the account name.
    pane.scrollTo = vi.fn();
    const back = document.createElement("button");
    back.dataset.testid = "accounts-back";
    pane.before(back);
    openFound(target({ id: "account.instructions", tab: "accounts", scope: { kind: "account", id: 3 } }));
    await vi.advanceTimersByTimeAsync(1600);
    expect(pane.querySelector("[data-found]")).toBeNull();
    expect(document.activeElement).toBe(back);
    back.remove();
  });

  it("opens only the account requested and abandons a late result on returning to the overview", async () => {
    pane.innerHTML = `<div data-setting-scope="account:1"><div data-setting="account.name"><input></div></div>`;
    pane.scrollTo = vi.fn();
    openFound(target({ id: "account.name", tab: "accounts", scope: { kind: "account", id: 2 } }));
    expect(getApp().settingsAccount).toBe(2);
    expect(pane.querySelector("[data-found]")).toBeNull();
    setApp({ settingsAccount: null });
    pane.replaceChildren();
    await vi.advanceTimersByTimeAsync(2000);
    expect(pane.scrollTo).not.toHaveBeenCalled();
  });

  it("leaves the current edit alone if recovery actions finish loading later", async () => {
    pane.innerHTML = `<div data-setting-scope="account:2"><input><div aria-busy="true" data-setting="account.sentCopies"><button>Repair</button></div></div>`;
    const button = pane.querySelector("button")!;
    button.getClientRects = () => [new DOMRect()] as unknown as DOMRectList;
    openFound(target({ id: "account.sentCopies", tab: "accounts", scope: { kind: "account", id: 2 } }));
    const name = pane.querySelector("input")!;
    name.focus();
    button.parentElement!.removeAttribute("aria-busy");
    await vi.advanceTimersByTimeAsync(2000);
    expect(document.activeElement).toBe(name);
    expect(pane.querySelector("[data-found]")).toBeNull();
  });

  it("stands down when the person goes to another section before the setting came", async () => {
    pane.innerHTML = `<div data-setting="general.language"></div>`;
    pane.scrollTop = 0;
    const scrollTo = vi.fn();
    pane.scrollTo = scrollTo as never;
    openFound(target({ id: "ai.nudge", under: "ai.followups" }));
    setApp({ settingsTab: "appearance" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(pane.querySelector("[data-found]")).toBeNull();
  });
});

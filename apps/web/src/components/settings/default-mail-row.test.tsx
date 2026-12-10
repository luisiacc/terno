// @vitest-environment jsdom
/** Plan 313: Settings → General's Default email app row, against a stand-in for main. */
import { setLocale, t } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DefaultMailState } from "~/desktop";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }));

const { DefaultMailRow } = await import("./general-tab");
const { useDefaultMail } = await import("~/lib/default-mail");

let state: DefaultMailState;
const bridge = { state: vi.fn(async () => state), make: vi.fn(async () => ({ ok: true, state: (state = { ...state, isDefault: true, current: "Terno" }) })) };
let host: HTMLDivElement;
let root: Root;
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const render = async () => {
  await act(async () => root.render(<DefaultMailRow />));
};

beforeEach(() => {
  setLocale("en", en);
  state = { can: true, isDefault: false, current: "Mail" };
  (window as { ternoDesktop?: unknown }).ternoDesktop = { defaultMail: bridge };
  useDefaultMail.setState({ state: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (window as { ternoDesktop?: unknown }).ternoDesktop;
});

it("names the app that opens email links and offers Make default; once made, shows Terno with no button", async () => {
  await render();
  expect(q("default-mail-row")!.textContent).toContain(t("settings.general.defaultMail.hint.other", { app: "Mail" }));
  const button = q("default-mail-make")!;
  expect(button.getAttribute("aria-describedby")).toBeTruthy();
  await act(async () => button.click());
  expect(bridge.make).toHaveBeenCalledTimes(1);
  expect(q("default-mail-make")).toBeNull();
  expect(q("default-mail-value")!.textContent).toBe("Terno");
  expect(q("default-mail-row")!.textContent).toContain(t("settings.general.defaultMail.hint.default"));
});

it("plan 368: another copy of Terno holding email links is called that, not named as if it were this one", async () => {
  state = { can: true, isDefault: false, current: "Terno", otherCopy: true };
  await render();
  const text = q("default-mail-row")!.textContent!;
  expect(text).toContain(t("settings.general.defaultMail.hint.otherCopy", { app: "Terno" }));
  expect(text).not.toContain(t("settings.general.defaultMail.hint.other", { app: "Terno" }));
  expect(q("default-mail-make")).not.toBeNull();
});

it("reads again when the window comes back to the front (the system's Use / Keep, or Mail's setting)", async () => {
  await render();
  expect(q("default-mail-make")).not.toBeNull();
  state = { ...state, isDefault: true };
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(q("default-mail-value")).not.toBeNull();
});

it("absent where Terno can't be the default, and without the bridge (the web, an older shell)", async () => {
  state = { can: false, isDefault: false, current: null };
  await render();
  expect(q("default-mail-row")).toBeNull();
  delete (window as { ternoDesktop?: unknown }).ternoDesktop;
  useDefaultMail.setState({ state: null });
  await render();
  expect(q("default-mail-row")).toBeNull();
});

it("an app the system doesn't name is \"another app\"", async () => {
  state = { can: true, isDefault: false, current: null };
  await render();
  expect(q("default-mail-row")!.textContent).toContain(t("settings.general.defaultMail.hint.unknown"));
});

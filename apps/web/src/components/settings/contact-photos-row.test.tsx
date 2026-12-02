// @vitest-environment jsdom
/** Plan 328: Settings → Appearance's Photos from Contacts row, against a stand-in backend and main. */
import type { AppSettings, ContactsAccess } from "@terno/core/rpc";
import { setLocale, t } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }));
const call = vi.hoisted(() => vi.fn());
vi.mock("~/rpc/connection", () => ({ client: { call, on: vi.fn(() => () => {}) } }));

const { ContactPhotosRow } = await import("./sender-pictures");
const { useApp } = await import("~/state/app");

let host: HTMLDivElement;
let root: Root;
let settings: AppSettings;
const update = vi.fn(async () => {});
const open = vi.fn(async () => true);
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const render = async () => {
  await act(async () => root.render(<ContactPhotosRow settings={useApp.getState().settings!} update={update} />));
};
const answer = (access: ContactsAccess, on: boolean) => call.mockResolvedValueOnce({ access, settings: { ...settings, contactPhotos: on } });

beforeEach(() => {
  setLocale("en", en);
  settings = { contactPhotos: false } as AppSettings;
  useApp.setState({ settings, host: { kind: "desktop", capabilities: { imap: true, agents: true, backgroundSync: true, network: "pinned", contactPhotos: true } } });
  (window as { ternoDesktop?: unknown }).ternoDesktop = { openContactsSettings: open };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  call.mockReset();
  update.mockClear();
  open.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (window as { ternoDesktop?: unknown }).ternoDesktop;
});

it("isn't there where no source is installed (the web)", async () => {
  useApp.setState({ host: { kind: "web", capabilities: { imap: false, agents: false, backgroundSync: false, network: "browser" } } });
  await render();
  expect(q("contact-photos-row")).toBeNull();
});

it("turning it on asks first; granted, the switch is on", async () => {
  await render();
  expect(q("contact-photos-row")!.textContent).toContain(t("settings.appearance.contactPhotos.hint"));
  answer("authorized", true);
  await act(async () => q("contact-photos-switch")!.click());
  expect(call).toHaveBeenCalledWith("contactPhotos.enable", {});
  expect(useApp.getState().settings!.contactPhotos).toBe(true);
  await render();
  expect(q("contact-photos-switch")!.getAttribute("aria-checked")).toBe("true");
  expect(q("contact-photos-row-error")).toBeNull();
});

it("denied: the switch stays off, the row says what happened and opens the one place to change it", async () => {
  await render();
  answer("denied", false);
  await act(async () => q("contact-photos-switch")!.click());
  expect(useApp.getState().settings!.contactPhotos).toBe(false);
  expect(q("contact-photos-row-error")!.textContent).toBe(t("settings.appearance.contactPhotos.denied"));
  expect(q("contact-photos-row-error")!.getAttribute("role")).toBe("alert");
  // announced with the switch, which isn't marked invalid: macOS said no, not the switch
  expect(q("contact-photos-switch")!.getAttribute("aria-describedby")).toContain(q("contact-photos-row-error")!.id);
  expect(q("contact-photos-switch")!.getAttribute("aria-invalid")).toBeNull();
  await act(async () => q("contact-photos-open")!.click());
  expect(open).toHaveBeenCalledTimes(1);
});

it("restricted says so, with nothing to open; a failure says try again", async () => {
  await render();
  answer("restricted", false);
  await act(async () => q("contact-photos-switch")!.click());
  expect(q("contact-photos-row-error")!.textContent).toBe(t("settings.appearance.contactPhotos.restricted"));
  expect(q("contact-photos-open")).toBeNull();
  call.mockRejectedValueOnce(new Error("synthetic"));
  await act(async () => q("contact-photos-switch")!.click());
  expect(q("contact-photos-row-error")!.textContent).toBe(t("settings.appearance.contactPhotos.failed"));
});

it("turning it off is a settings update, and clears what the row said", async () => {
  useApp.setState({ settings: { ...settings, contactPhotos: true } });
  await render();
  await act(async () => q("contact-photos-switch")!.click());
  expect(update).toHaveBeenCalledWith({ contactPhotos: false });
  expect(call).not.toHaveBeenCalled();
});

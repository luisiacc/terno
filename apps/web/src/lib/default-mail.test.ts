// @vitest-environment jsdom
/** Plan 313: Terno as the default email app: the once-per-install question and making it so. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DefaultMailState } from "~/desktop";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const snacks = vi.hoisted(() => ({ said: [] as { tone: string; message: string; id?: string; action?: { onClick?: () => void } }[] }));
vi.mock("./snack", async () => {
  const { create } = await import("zustand");
  const useSnack = create(() => ({ current: null as { id: string } | null }));
  const show = (tone: string) => (message: string | { message: string; id?: string }, o?: object) =>
    snacks.said.push(typeof message === "string" ? { tone, message, ...o } : { tone, ...message });
  const dismissSnack = (id: string) => snacks.said.push({ tone: "dismissed", message: id });
  return { useSnack, dismissSnack, snack: Object.assign(show("neutral"), { success: show("success"), error: show("error") }) };
});
vi.mock("~/state/list", async () => {
  const { create } = await import("zustand");
  return { useList: create(() => ({ items: [] as unknown[] })) };
});

const { startDefaultMail, makeDefaultMail, useDefaultMail, OFFERED_KEY, OFFER_DELAY_MS, OFFER_ID } = await import("./default-mail");
const { useSnack } = await import("./snack");
const { useList } = await import("~/state/list");
const { getApp, setApp } = await import("~/state/app");
const { useSetup } = await import("./first-run");
const { t } = await import("@terno/i18n");

const OTHER: DefaultMailState = { can: true, isDefault: false, current: "Mail" };
let state: DefaultMailState;
let make: () => Promise<{ ok: boolean; state: DefaultMailState } | null>;
const bridge = { state: vi.fn(async () => state), make: vi.fn(() => make()) };
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const offers = () => snacks.said.filter((s) => s.id === OFFER_ID);

beforeEach(() => {
  vi.useFakeTimers();
  snacks.said.length = 0;
  localStorage.clear();
  state = OTHER;
  make = async () => ({ ok: true, state: { ...OTHER, isDefault: true, current: "Terno" } });
  (window as { ternoDesktop?: unknown }).ternoDesktop = { defaultMail: bridge };
  useList.setState({ items: [] });
  useSnack.setState({ current: null });
  useDefaultMail.setState({ state: null });
  setApp({ accounts: [{ id: 1 }] as never, dialog: null });
});
afterEach(() => {
  vi.useRealTimers();
  delete (window as { ternoDesktop?: unknown }).ternoDesktop;
});

it("reads the state at boot (Settings' find needs it), and asks once mail shows, after a pause", async () => {
  const stop = startDefaultMail();
  await settle();
  expect(useDefaultMail.getState().state).toEqual(OTHER);
  vi.advanceTimersByTime(OFFER_DELAY_MS * 3);
  expect(offers()).toEqual([]);
  useList.setState({ items: [{ id: 1 }] as never });
  vi.advanceTimersByTime(OFFER_DELAY_MS - 1);
  expect(offers()).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(offers()).toMatchObject([{ message: t("defaultMail.offer.title"), description: t("defaultMail.offer.body"), background: true }]);
  // queued behind the user's own snacks: not asked until it's on screen
  expect(localStorage.getItem(OFFERED_KEY)).toBeNull();
  useSnack.setState({ current: { id: OFFER_ID } as never });
  expect(localStorage.getItem(OFFERED_KEY)).toBe("1");
  stop();
});

it("rows already there at boot count; a dialog opening in the pause makes it wait for the dialog to close", async () => {
  useList.setState({ items: [{ id: 1 }] as never });
  startDefaultMail();
  await settle();
  setApp({ dialog: "settings" });
  vi.advanceTimersByTime(OFFER_DELAY_MS);
  expect(offers()).toEqual([]);
  setApp({ dialog: null });
  vi.advanceTimersByTime(OFFER_DELAY_MS);
  expect(offers()).toHaveLength(1);
});

it("plan 498: never behind the setup (its last step comes after the account), nor Pro's welcome; asked once they're gone", async () => {
  useList.setState({ items: [{ id: 1 }] as never });
  useSetup.setState({ open: true });
  startDefaultMail();
  await settle();
  vi.advanceTimersByTime(OFFER_DELAY_MS * 3);
  expect(offers()).toEqual([]);
  const { plan } = getApp();
  setApp({ plan: { ...plan, purchase: { claim: "none", welcome: 1 } } as never });
  useSetup.setState({ open: false });
  vi.advanceTimersByTime(OFFER_DELAY_MS * 3);
  expect(offers()).toEqual([]);
  setApp({ plan });
  vi.advanceTimersByTime(OFFER_DELAY_MS);
  expect(offers()).toHaveLength(1);
});

it("never asks: once asked, without an account, where it can't be, or when it already is (then marked)", async () => {
  useList.setState({ items: [{ id: 1 }] as never });
  const tryOnce = async () => {
    snacks.said.length = 0;
    const stop = startDefaultMail();
    await settle();
    vi.advanceTimersByTime(OFFER_DELAY_MS * 2);
    stop();
    return offers().length;
  };
  localStorage.setItem(OFFERED_KEY, "1");
  expect(await tryOnce()).toBe(0);
  localStorage.clear();
  setApp({ accounts: [] });
  expect(await tryOnce()).toBe(0);
  setApp({ accounts: [{ id: 1 }] as never });
  state = { can: false, isDefault: false, current: null };
  expect(await tryOnce()).toBe(0);
  state = { ...OTHER, isDefault: true };
  expect(await tryOnce()).toBe(0);
  expect(localStorage.getItem(OFFERED_KEY)).toBe("1");
});

it("Make default: done says so; refused says where else to do it", async () => {
  await makeDefaultMail();
  expect(snacks.said.at(-1)).toMatchObject({ tone: "success", message: t("defaultMail.made") });
  expect(useDefaultMail.getState().state?.isDefault).toBe(true);
  make = async () => ({ ok: false, state: OTHER });
  await makeDefaultMail();
  expect(snacks.said.at(-1)).toMatchObject({ tone: "error", message: t("defaultMail.failed"), description: t("defaultMail.failedHint") });
  make = async () => null;
  await makeDefaultMail();
  expect(snacks.said.at(-1)).toMatchObject({ tone: "error" });
});

it("Make default while the system asks: read once when the window is back; Use says so, Keep says nothing", async () => {
  make = async () => ({ ok: true, state: OTHER });
  await makeDefaultMail();
  expect(snacks.said).toEqual([]);
  // Keep
  window.dispatchEvent(new Event("focus"));
  await settle();
  expect(snacks.said).toEqual([]);
  // a later change elsewhere isn't announced as this one
  state = { ...OTHER, isDefault: true };
  window.dispatchEvent(new Event("focus"));
  await settle();
  expect(snacks.said).toEqual([]);
  // Use
  state = OTHER;
  await makeDefaultMail();
  state = { ...OTHER, isDefault: true };
  window.dispatchEvent(new Event("focus"));
  await settle();
  expect(snacks.said).toMatchObject([{ tone: "success", message: t("defaultMail.made") }]);
});

it("Codex code review: a window back from hidden asks (nothing else changed); one another window already asked from goes unseen", async () => {
  useList.setState({ items: [{ id: 1 }] as never });
  let visibility = "hidden";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  try {
    startDefaultMail();
    await settle();
    vi.advanceTimersByTime(OFFER_DELAY_MS * 2);
    expect(offers()).toEqual([]);
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(OFFER_DELAY_MS);
    expect(offers()).toHaveLength(1);
    // queued behind other snacks meanwhile, another window asked and marked it
    localStorage.setItem(OFFERED_KEY, "1");
    useSnack.setState({ current: { id: OFFER_ID } as never });
    expect(snacks.said.at(-1)).toEqual({ tone: "dismissed", message: OFFER_ID });
  } finally {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  }
});

it("Codex code review: the window back before main's answer is handled still reads once", async () => {
  let answer!: (r: { ok: boolean; state: DefaultMailState }) => void;
  make = () => new Promise((r) => (answer = r));
  const done = makeDefaultMail();
  state = { ...OTHER, isDefault: true };
  window.dispatchEvent(new Event("focus"));
  answer({ ok: true, state: OTHER });
  await done;
  await settle();
  expect(snacks.said).toMatchObject([{ tone: "success", message: t("defaultMail.made") }]);
});

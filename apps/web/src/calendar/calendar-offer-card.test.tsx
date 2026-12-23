// @vitest-environment jsdom
/** Plan 542: the card's words, and its one press: Calendar on, shown, and its list of accounts open. */
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }));
const calls = vi.hoisted(() => [] as { method: string; params: unknown; settle: (value?: unknown, error?: Error) => void }[]);
vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string, params: unknown) => new Promise((resolve, reject) => calls.push({ method, params, settle: (value, error) => (error ? reject(error) : resolve(value)) })),
    on: () => () => {}, onAttach: () => () => {}, connectionVersion: 1,
  },
}));

const { NO_CALENDAR } = await import("@terno/client/calendar/engine");
const { SidebarOffer } = await import("~/components/sidebar-offer");
const { calendar, setSurface, useCalendar, useCalendarState } = await import("./state");
const { useOfferMark } = await import("./calendar-offer");
const { onAddCalendars } = await import("./add-request");
const { useSnack } = await import("~/lib/snack");
const { getApp, setApp } = await import("~/state/app");

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
const SETTINGS = { tips: true, calendarEnabled: false, addAccountCalendar: null, useSpaces: false };
const card = () => host.querySelector("[data-testid=calendar-offer]");
const button = () => host.querySelector<HTMLButtonElement>("[data-testid=calendar-offer-set-up]")!;
const asked = (method: string) => calls.filter((c) => c.method === method);
const PRO = { id: "pro", rank: 10, name: null, tagline: null, benefits: null, monthly: { amount: 12, currency: "USD" }, yearly: null };
const FREE = { plan: { tier: "free" }, offer: { available: true, tiers: [PRO], revision: 1 } };
const show = (kinds: string[], settings: object = {}, plan: object = FREE) => act(async () => {
  setApp({ devAi: {}, demo: false, owner: { email: "ana@example.com" }, plan, surface: "mail", spaces: [], spaceId: null, accounts: kinds.map((kind, i) => ({ id: i + 1, kind, email: `${i}@example.com`, displayName: "" })), settings: { ...SETTINGS, ...settings } } as never);
  root.render(<SidebarOffer />);
});
const settle = (method: string, value?: unknown, error?: Error) => act(async () => {
  asked(method).at(-1)!.settle(value, error);
  await new Promise((r) => setTimeout(r, 0));
});

beforeEach(async () => {
  setLocale("en", en);
  await act(async () => root.render(null));
  calls.length = 0;
  localStorage.clear();
  setApp({ settings: null });
  useCalendar.setState(NO_CALENDAR, true);
  useOfferMark.setState({ mark: null });
  useSnack.setState({ current: null });
});

it("names what they have", async () => {
  for (const [kinds, title, line, press] of [
    [["gmail"], "Your calendar, in Terno", "See your Google Calendar events beside your email.", "Set up Calendar"],
    [["outlook"], "Your calendar, in Terno", "See your Outlook events beside your email.", "Set up Calendar"],
    [["gmail", "outlook", "imap"], "Your calendar, in Terno", "See your Google Calendar and Outlook events beside your email.", "Set up Calendar"],
    [["imap"], "Terno has a calendar", "Plan your days and keep invitations beside your email.", "Open Calendar"],
  ] as const) {
    await show([...kinds]);
    expect([...host.querySelectorAll("p")].map((p) => p.textContent)).toEqual([title, line]);
    expect(button().textContent).toBe(press);
  }
});

it("one press turns Calendar on, shows it and opens its accounts; pressed again meanwhile, nothing more", async () => {
  const open = vi.fn();
  const stop = onAddCalendars(open);
  await show(["gmail"]);
  await act(async () => button().click());
  await act(async () => button().click());
  expect(asked("settings.update").map((c) => c.params)).toEqual([{ calendarEnabled: true }]);
  // nothing moves before it's saved
  expect(getApp().surface).toBe("mail");
  await settle("settings.update", { ...SETTINGS, calendarEnabled: true });
  expect([getApp().surface, card(), useOfferMark.getState().mark]).toEqual(["calendar", null, "done"]);
  expect(open).not.toHaveBeenCalled();
  // Calendar, coming up, reads once: the same read opens the list
  const off = calendar.start();
  await settle("calendar.state", { enabled: true, calendars: [], connections: [], revision: 1 });
  await settle("calendar.range", []);
  expect(open).toHaveBeenCalledTimes(1);
  off();
  stop();
});

it("a save that fails says so and keeps the card, and Mail", async () => {
  await show(["gmail"]);
  await act(async () => button().click());
  await settle("settings.update", undefined, new Error("The disk is full."));
  expect(useSnack.getState().current?.message).toBe("The disk is full.");
  expect([getApp().surface, card() !== null, useOfferMark.getState().mark === "done", button().getAttribute("aria-busy")]).toEqual(["mail", true, false, null]);
});

it("other accounts have nothing to connect: Calendar opens, its list doesn't", async () => {
  await show(["imap"]);
  await act(async () => button().click());
  await settle("settings.update", { ...SETTINGS, calendarEnabled: true });
  expect(getApp().surface).toBe("calendar");
  expect(asked("calendar.state")).toEqual([]);
});

it("Calendar on since before Google opened: told only if its accounts were never asked for, and nothing to turn on", async () => {
  const state = (grant: string) => ({ enabled: true, calendars: [], revision: 1, connections: [{ accountId: 1, provider: "google", grant, trouble: null, checkedAt: null }] });
  await show(["gmail"], { calendarEnabled: true });
  // not before the calendars say
  expect(card()).toBeNull();
  await settle("calendar.state", state("none"));
  expect(card()).not.toBeNull();
  await act(async () => button().click());
  expect([getApp().surface, asked("settings.update").length, card()]).toEqual(["calendar", 0, null]);
  const open = vi.fn();
  const stops = [onAddCalendars(open), calendar.start()];
  await settle("calendar.state", state("none"));
  await settle("calendar.range", []);
  expect(open).toHaveBeenCalledTimes(1);
  for (const stop of stops) stop();

  await act(async () => root.render(null));
  useOfferMark.setState({ mark: null });
  await show(["gmail"], { calendarEnabled: true });
  await settle("calendar.state", state("granted"));
  expect([card(), useOfferMark.getState().mark]).toEqual([null, "done"]);
});

it("the × hides it for good, and focus that was on it goes to the footer", async () => {
  const footer = document.createElement("button");
  footer.dataset.testid = "open-ask";
  document.body.append(footer);
  await show(["gmail"]);
  const close = host.querySelector<HTMLButtonElement>("[data-testid=calendar-offer-dismiss]")!;
  expect(close.getAttribute("aria-label")).toBe("Hide this");
  close.focus();
  await act(async () => close.click());
  expect([card(), localStorage.getItem("terno:calendar-offer")]).toEqual([null, "done"]);
  expect(document.activeElement).toBe(footer);
  footer.remove();
});

it("one offer at a time: Pro's waits behind it, a subscriber's prompt goes before it", async () => {
  const shown = () => [...host.children].map((c) => (c as HTMLElement).dataset.testid);
  await show(["gmail"]);
  expect(shown()).toEqual(["calendar-offer"]);
  await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=calendar-offer-dismiss]")!.click());
  expect(shown()).toEqual(["pro-offer"]);
  useOfferMark.setState({ mark: null });
  await show(["gmail"], {}, { plan: { tier: "pro" }, suggestUpgrade: true, upgrade: { ...PRO, id: "pro_plus", name: "Pro+" } });
  expect(shown()).toEqual(["pro-upgrade-prompt"]);
});

it("the week starts only once it's in front of someone: this window's, with nothing over it", async () => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  await show(["gmail"]);
  expect([card() !== null, localStorage.getItem("terno:calendar-offer")]).toEqual([true, null]);
  host.setAttribute("inert", "");
  focus.mockReturnValue(true);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(localStorage.getItem("terno:calendar-offer")).toBeNull();
  await act(async () => host.removeAttribute("inert"));
  expect(Number(localStorage.getItem("terno:calendar-offer"))).toBeGreaterThan(0);
  focus.mockRestore();
});

it("another space gone to while it saves: Calendar is on and the card gone, but this window stays where it went", async () => {
  await show(["gmail", "imap"], { useSpaces: true });
  await act(async () => setApp({ spaces: [{ id: "a", name: "A", accounts: [1] }, { id: "b", name: "B", accounts: [2] }], spaceId: "a" } as never));
  await act(async () => button().click());
  await act(async () => setApp({ spaceId: "b" }));
  await settle("settings.update", { ...SETTINGS, useSpaces: true, calendarEnabled: true });
  expect([getApp().surface, getApp().spaceId, card(), useOfferMark.getState().mark]).toEqual(["mail", "b", null, "done"]);
});

it("back in Mail, the keys are at the footer: the button went with the card", async () => {
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => { run(0); return 0; });
  const footer = document.createElement("button");
  footer.dataset.testid = "open-ask";
  document.body.append(footer);
  await show(["imap"]);
  button().focus();
  await act(async () => button().click());
  await settle("settings.update", { ...SETTINGS, calendarEnabled: true });
  footer.blur();
  await act(async () => setSurface("mail"));
  expect(document.activeElement).toBe(footer);
  footer.remove();
});

it("done, the sidebar takes nothing from the calendars as they change", async () => {
  let renders = 0;
  function Reader() {
    useCalendarState(false);
    renders++;
    return null;
  }
  await act(async () => root.render(<Reader />));
  for (let revision = 1; revision <= 3; revision++) await act(async () => useCalendar.setState({ state: { ...NO_CALENDAR.state, enabled: true, revision } }));
  expect(renders).toBe(1);
});

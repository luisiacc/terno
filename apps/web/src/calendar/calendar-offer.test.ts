// @vitest-environment jsdom
/** Plan 542: who sees Calendar's one card in the sidebar, and what ends it for good. */
import type { CalendarConnection } from "@terno/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(async () => ({})), on: () => () => {}, onAttach: () => () => {}, connectionVersion: 1 } }));
const { CALENDAR_OFFER_KEY, CALENDAR_OFFER_MS, calendarOfferFor, calendarOfferSeen, closeCalendarOffer, finishCalendarOffer, parseMark, useOfferMark } = await import("./calendar-offer");
const { NO_CALENDAR } = await import("@terno/client/calendar/engine");
const { useConnecting } = await import("./connect");
const { useCalendar } = await import("./state");
const { tipShown } = await import("~/lib/tips");
const { setApp } = await import("~/state/app");

const NOW = Date.UTC(2027, 0, 20);
const SETTINGS = { tips: true, calendarEnabled: false, addAccountCalendar: null, useSpaces: false };
const gmail = { id: 1, kind: "gmail" }, outlook = { id: 2, kind: "outlook" }, imap = { id: 3, kind: "imap" };
const mark = () => useOfferMark.getState().mark;

function rule(state: Record<string, unknown> = {}, facts: Partial<Parameters<typeof calendarOfferFor>[1]> = {}, settings: Record<string, unknown> = {}) {
  return calendarOfferFor(
    { devAi: {}, demo: false, accounts: [gmail], spaces: [], spaceId: null, settings: { ...SETTINGS, ...settings }, ...state } as never,
    { mark: null, setup: false, now: NOW, web: false, ...facts },
  );
}

beforeEach(() => {
  localStorage.clear();
  useOfferMark.setState({ mark: null });
  useCalendar.setState(NO_CALENDAR, true);
  setApp({ devAi: {}, demo: false, accounts: [gmail], settings: { ...SETTINGS } } as never);
});

describe("who sees it", () => {
  it("a Google or Outlook account, by name; other accounts hear of Terno's own calendar", () => {
    expect(rule()).toEqual({ on: false, google: true, outlook: false });
    expect(rule({ accounts: [outlook, imap] })).toEqual({ on: false, google: false, outlook: true });
    expect(rule({ accounts: [gmail, outlook] })).toEqual({ on: false, google: true, outlook: true });
    expect(rule({ accounts: [imap] })).toEqual({ on: false, google: false, outlook: false });
    expect(rule({ accounts: [] })).toBeNull();
  });

  it("nobody while Google's and Outlook's calendars are closed, in setup, the demo or the web, with Tips off, or once asked", () => {
    expect(rule({ devAi: null })).toBeNull();
    expect(rule({ devAi: null, accounts: [imap] })).toBeNull();
    expect(rule({ demo: true })).toBeNull();
    expect(rule({ settings: null })).toBeNull();
    expect(rule({}, { setup: true })).toBeNull();
    expect(rule({}, { web: true })).toBeNull();
    expect(rule({}, {}, { tips: false })).toBeNull();
    for (const picked of [true, false]) expect(rule({}, {}, { addAccountCalendar: picked })).toBeNull();
  });

  it("the window's space decides: one of other accounts waits while a Gmail account is elsewhere", () => {
    const space = (accounts: number[]) => ({ accounts: [gmail, imap], spaces: [{ id: "s", name: "S", accounts }], spaceId: "s" });
    expect(rule(space([3]), {}, { useSpaces: true })).toBeNull();
    expect(rule(space([1]), {}, { useSpaces: true })).toEqual({ on: false, google: true, outlook: false });
  });

  it("Calendar turned on while they were closed (1.1.14): a Gmail account may still be told, other accounts have it already", () => {
    expect(rule({}, {}, { calendarEnabled: true })).toEqual({ on: true, google: true, outlook: false });
    expect(rule({ accounts: [imap] }, {}, { calendarEnabled: true })).toBeNull();
  });

  it("for a week from when it was first seen, and not once it's done", () => {
    expect(rule({}, { mark: NOW - CALENDAR_OFFER_MS + 1 })).not.toBeNull();
    expect(rule({}, { mark: NOW - CALENDAR_OFFER_MS })).toBeNull();
    expect(rule({}, { mark: "done" })).toBeNull();
  });
});

describe("what's kept", () => {
  it("the week starts when it's seen, once; a clock set back starts it again", () => {
    calendarOfferSeen(NOW);
    calendarOfferSeen(NOW + 1000);
    expect(localStorage.getItem(CALENDAR_OFFER_KEY)).toBe(String(NOW));
    calendarOfferSeen(NOW - 5000);
    expect(mark()).toBe(NOW - 5000);
    calendarOfferSeen(NOW - 5000 + CALENDAR_OFFER_MS);
    expect(localStorage.getItem(CALENDAR_OFFER_KEY)).toBe("done");
    // seen again somewhere it's still drawn: done stays done
    calendarOfferSeen(NOW);
    expect(mark()).toBe("done");
  });

  it("reads what's stored, and nothing from what isn't a time", () => {
    expect(["done", "1200", null, "", "-3", "soon"].map(parseMark)).toEqual(["done", 1200, null, null, null, null]);
  });

  it("another window's press is heard here", () => {
    localStorage.setItem(CALENDAR_OFFER_KEY, "done");
    window.dispatchEvent(new StorageEvent("storage", { key: CALENDAR_OFFER_KEY }));
    expect(mark()).toBe("done");
  });

  it("storage refused: closed for this session all the same", () => {
    const refused = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    finishCalendarOffer();
    refused.mockRestore();
    expect(mark()).toBe("done");
  });

  it("closed, the invitation tip that says the same goes too", () => {
    closeCalendarOffer();
    expect([mark(), tipShown("calendar-invitation")]).toEqual(["done", true]);
  });
});

describe("found another way", () => {
  const enabled = (calendarEnabled: boolean) => setApp({ settings: { ...SETTINGS, calendarEnabled } } as never);
  const connections = (grant: CalendarConnection["grant"]) =>
    useCalendar.setState({ state: { enabled: true, calendars: [], revision: 1, connections: [{ accountId: 1, provider: "google", grant, trouble: null, checkedAt: null }] } });

  it("Calendar turned on or off elsewhere ends it; being on already doesn't", () => {
    enabled(true);
    expect(mark()).toBe("done");
    useOfferMark.setState({ mark: null });
    setApp({ settings: null });
    enabled(true);
    expect(mark()).toBeNull();
    enabled(false);
    expect(mark()).toBe("done");
  });

  it("an account's Connect pressed ends it, whatever becomes of the sign-in", () => {
    useConnecting.setState({ accounts: new Set([1]) });
    useConnecting.setState({ accounts: new Set() });
    expect(mark()).toBe("done");
  });

  it("an account's calendars asked for ends it; read and never asked for doesn't", () => {
    connections("none");
    expect(mark()).toBeNull();
    connections("refused");
    expect(mark()).toBe("done");
  });

  it("nothing counts while Google's and Outlook's calendars are closed", () => {
    setApp({ devAi: null });
    enabled(true);
    enabled(false);
    connections("granted");
    finishCalendarOffer();
    expect([mark(), localStorage.getItem(CALENDAR_OFFER_KEY)]).toEqual([null, null]);
  });
});

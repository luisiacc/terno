// @vitest-environment jsdom
/**
 * Plan 161, pass 3: Today's line says one thing, with no second total to read against the Inbox's. Plan 204: no cap, so
 * nothing past it. Plan 210 (iteration 3): its numbers by when and who, each unsaid at zero. Plan 324: said as the lead,
 * what's due in the ink, who is waiting quieter under it.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(async () => null), on: () => () => {}, connectionVersion: 1 } }));

const { TodayLine } = await import("./today-line");
const { useApp, getApp } = await import("~/state/app");
const { useToday } = await import("~/state/today");

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
const line = () => host.querySelector("[data-testid=today-line]")?.textContent ?? "";
const part = (id: string) => host.querySelector(`[data-testid=${id}]`);
const toggle = () => host.querySelector("[data-testid=today-coming-up], [data-testid=wm-coming-up]");

async function show(today: number, o: { missed?: number; waiting?: number; overdue?: number; comingUp?: number; open?: boolean } = {}) {
  await act(async () => {
    useApp.setState({ counts: { ...getApp().counts, today: 99, inboxWaiting: 165 } });
    useToday.setState({ counts: { missed: o.missed ?? 0, today, waiting: o.waiting ?? 0, overdue: o.overdue ?? 0 }, comingUp: o.comingUp ?? 0, comingUpOpen: o.open ?? false });
    root.render(<TodayLine />);
  });
}

it("plan 324: what's due, then who is waiting; each unsaid at zero; no cap, never the Inbox's count nor the badge's sum", async () => {
  await show(3, { missed: 1, waiting: 5 });
  expect(part("today-due")!.textContent).toBe("1 missed and 3 to do today.");
  expect(part("today-waiting")!.textContent).toBe("5 waiting on you.");
  // the second sentence is the quieter one
  // the rows' calmer ink (the owner), the second quieter still
  expect(part("today-due")!.className).toContain("text-feed-ink");
  expect(part("today-waiting")!.className).toContain("text-muted-foreground");
  expect(line()).not.toMatch(/165|99|this week|newest|See all/);
  expect(toggle()).toBeNull();
  await show(6, { waiting: 8 });
  // one line (the owner): the sentences run on, never stacked
  expect(line()).toBe("6 to do today. 8 waiting on you.");
  expect(part("today-due")!.className).not.toContain("block");
  expect(part("today-waiting")!.className).not.toContain("block");
  await show(0, { missed: 2 });
  expect(line()).toBe("2 missed.");
  // waiting alone leads, in the ink
  await show(0, { waiting: 1 });
  expect(part("today-due")).toBeNull();
  expect(part("today-waiting")!.className).toContain("text-feed-ink");
  expect(part("today-waiting")!.className).not.toContain("text-muted-foreground");
  expect(line()).toBe("1 waiting on you.");
  // nothing to say, no paragraph at all
  await show(0);
  expect(host.querySelector("[data-testid=today-line]")).toBeNull();
});

it("plan 210 (iteration 5, revision 6): of those waiting, the broken promises needed ahead, beside it, never a second total", async () => {
  await show(3, { missed: 1, waiting: 5, overdue: 1 });
  expect(part("today-waiting")!.textContent).toBe("5 waiting on you, 1 overdue.");
  await show(0, { waiting: 2, overdue: 2 });
  expect(line()).toBe("2 waiting on you, 2 overdue.");
});

it("in Spanish too", async () => {
  const { setLocale } = await import("@terno/i18n");
  const { default: es } = await import("@terno/i18n/locales/es");
  const { default: en } = await import("@terno/i18n/locales/en");
  setLocale("es", es);
  try {
    await show(3, { missed: 1, waiting: 5 });
    expect(part("today-due")!.textContent).toBe("1 se te pasó y 3 por hacer hoy.");
    expect(part("today-waiting")!.textContent).toBe("5 te esperan.");
    await show(0, { waiting: 1 });
    expect(line()).toBe("1 te espera.");
    await show(3, { missed: 1, waiting: 5, overdue: 1 });
    expect(part("today-waiting")!.textContent).toBe("5 te esperan, 1 con retraso.");
  } finally {
    setLocale("en", en);
  }
});

it("plan 210 (iteration 4, revision 9): Coming up isn't said in the lead (it's a pill under the rows), open or shut", async () => {
  await show(2, { comingUp: 4 });
  expect(line()).toBe("2 to do today.");
  expect(toggle()).toBeNull();
  await show(2, { comingUp: 4, open: true });
  expect(line()).toBe("2 to do today.");
});

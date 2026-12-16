// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
// everything observed is on screen
vi.stubGlobal("IntersectionObserver", class { constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {} observe() { this.cb([{ isIntersecting: true }]); } unobserve() {} disconnect() {} });
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(async () => ({})), on: () => () => {} } }));
// plan 480: the sunrise as the feed asks for it (clear-sky.test plays it)
const rose = vi.hoisted(() => ({ skies: [] as (Element | null)[] }));
vi.mock("./clear-sky", async (actual) => ({ ...(await actual<typeof import("./clear-sky")>()), riseSun: (el: Element | null) => void rose.skies.push(el) }));

const { WhatMattersFeed } = await import("./feed");
const { drawn } = await import("@terno/client/feed");
const { useToday } = await import("~/state/today");
const { listAnchor, useList } = await import("~/state/list");

const { dayKeyOf } = await import("@terno/core");
const DAY = 86_400_000;
const zero = { missed: 0, today: 0, waiting: 0, overdue: 0 };
let host: HTMLDivElement;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => host.remove());

async function draw() {
  const root = createRoot(host);
  await act(async () => root.render(<WhatMattersFeed />));
  return root;
}

describe("plan 222: an empty, clear What matters", () => {
  // a pane 600 px tall and rows 100 px, so the virtualizer draws them (jsdom lays nothing out)
  let paneHeight = 600;
  beforeEach(() => void (paneHeight = 600));
  beforeAll(() => {
    const height = function (this: HTMLElement) {
      return this.hasAttribute("data-keep-scroll") ? paneHeight : 100;
    };
    for (const key of ["offsetHeight", "clientHeight"]) Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: height });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 800 });
  });
  afterAll(() => {
    for (const key of ["offsetHeight", "clientHeight", "offsetWidth"]) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
  });

  it("draws the horizon on the feed's column with no rows, as its first row (the owner, 2026-12-10: one place, rows or none), with what you're free until and the first clear day", async () => {
    const at = Date.now() + 2 * DAY;
    const d = new Date(at);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    useList.setState({ items: [], loading: false });
    useToday.setState({ rows: [], answered: true, answeredDay: dayKeyOf(Date.now()), counts: zero, comingUp: 1, moments: [{ at, timed: true, day }] });
    const root = await draw();
    expect(host.querySelector("[data-testid=list-empty]")).toBeNull();
    const clear = host.querySelector("[data-index='0'] [data-testid=wm-clear]")!;
    expect(clear.querySelector("[data-testid=wm-horizon]")).not.toBeNull();
    expect(clear.querySelector("[data-testid=wm-clear-words]")!.textContent).toMatch(/^Nothing needs you until \w+day\.$/);
    expect(clear.querySelector("[data-testid=wm-clear-day]")!.textContent).toBe("Clear day No. 1");
    // the feed's column, as the header's; one title, the horizon's words (no second, empty paragraph)
    expect(clear.closest("[data-index] > div")!.className).toContain("max-w-[44rem]");
    expect(clear.querySelectorAll("p").length).toBe(2);
    // plan 324: under the horizon, the pills as under any feed (Codex's critique, 4)
    const pills = host.querySelector("[data-index='1'] [data-testid=wm-pills]")!;
    // the owner (2026-12-10): the horizon and its pills in the middle of the pane, (600 - 200) / 2 above them
    expect([...host.querySelectorAll<HTMLElement>("[data-index]")].map((e) => e.style.transform)).toEqual(["translateY(200px)", "translateY(300px)"]);
    expect(pills.querySelector("[data-testid=wm-earlier]")!.getAttribute("aria-expanded")).toBe("false");
    expect(pills.querySelector("[data-testid=wm-coming-up]")!.textContent).toBe("1 coming up");
    act(() => root.unmount());
  });

  it("the owner (2026-12-10): with rows under it (the digest, Earlier's history), the horizon and the pills stay in the middle of the pane; what's below starts under them", async () => {
    useList.setState({ items: [], loading: false });
    const rows = [{ id: "digest", threadId: 0 }, { id: "history:7", threadId: 7, group: "history" }] as never;
    useToday.setState({ rows, answered: true, answeredDay: dayKeyOf(Date.now()), counts: zero, comingUp: 0, moments: [] });
    const root = await draw();
    // the horizon, the centred digest and the pills: (600 - 300) / 2 above them; the history's row after the pills
    expect([...host.querySelectorAll<HTMLElement>("[data-index]")].map((e) => e.style.transform)).toEqual(["translateY(150px)", "translateY(250px)", "translateY(350px)", "translateY(450px)"]);
    expect(host.querySelector("[data-index='2'] [data-testid=wm-pills]")).not.toBeNull();
    act(() => root.unmount());
  });

  it("Codex code review: the window grows while the feed is scrolled: what's on screen stays put; at the top, centred afresh; and coming back keeps the horizon above the first item", async () => {
    const observers: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class { constructor(cb: (entries: unknown[]) => void) { observers.push(() => cb([])); } observe() {} unobserve() {} disconnect() {} });
    useList.setState({ items: [], loading: false });
    const rows = [{ id: "digest", threadId: 0 }, { id: "history:7", threadId: 7, group: "history" }] as never;
    useToday.setState({ rows, answered: true, answeredDay: dayKeyOf(Date.now()), counts: zero, comingUp: 0, moments: [] });
    const root = await draw();
    const pane = host.querySelector<HTMLElement>("[data-keep-scroll]")!;
    const first = () => host.querySelector<HTMLElement>("[data-index='0']")!.style.transform;
    // 40 px down, the horizon still on screen: coming back is 40 px down again, not the history row at the top
    pane.scrollTop = 40;
    const at = listAnchor.scrollAt!()!;
    expect(at.id).toBe(7);
    expect(at.into).toBeCloseTo((40 - 450) / 100);
    // 100 px taller: the room above grows by 50, and the scroll with it
    paneHeight = 700;
    await act(async () => observers.forEach((o) => o()));
    expect(first()).toBe("translateY(200px)");
    expect(pane.scrollTop).toBe(90);
    // at the top, centred afresh
    pane.scrollTop = 0;
    paneHeight = 600;
    await act(async () => observers.forEach((o) => o()));
    expect(first()).toBe("translateY(150px)");
    expect(pane.scrollTop).toBe(0);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    act(() => root.unmount());
  });

  it("before the first answer, the skeleton; with none (its request failed, Codex code review), no horizon: never a clear day counted", async () => {
    for (const loading of [true, false]) {
      useList.setState({ items: [], loading });
      useToday.setState({ rows: [], answered: false, answeredDay: null, counts: zero, comingUp: 0, moments: [] });
      const root = await draw();
      expect(host.querySelector("[data-testid=wm-clear]")).toBeNull();
      expect(localStorage.getItem("terno.whatMatters.clearDays")).toBeNull();
      act(() => root.unmount());
    }
  });

  it("plan 480: the sun rises once as the last thing that needed you goes while the feed is open, never on the first answer", async () => {
    rose.skies = [];
    // (the horizon's own arrival plays too: WAAPI, which jsdom hasn't)
    Element.prototype.getAnimations = () => [];
    Element.prototype.animate = (() => ({})) as unknown as Element["animate"];
    useList.setState({ items: [], loading: false });
    // mounted before any answer; the first one says nothing needs you: drawn still (Codex code review, 2)
    useToday.setState({ rows: [], answered: false, answeredDay: null, counts: zero, comingUp: 0, moments: [] });
    const root = await draw();
    await act(async () => useToday.setState({ answered: true, answeredDay: dayKeyOf(Date.now()) }));
    expect(host.querySelector("[data-testid=wm-clear]")).not.toBeNull();
    expect(rose.skies).toEqual([]);
    await act(async () => useToday.setState({ counts: { ...zero, today: 1 } }));
    await act(async () => useToday.setState({ counts: zero }));
    expect(rose.skies.length).toBe(1);
    expect(rose.skies[0]?.getAttribute("data-testid")).toBe("wm-clear");
    // another clear answer, fresh rows and counts: still clear, no second sunrise
    await act(async () => useToday.setState({ rows: [{ id: "digest", threadId: 0 }] as never, counts: { ...zero }, comingUp: 1 }));
    expect(rose.skies.length).toBe(1);
    act(() => root.unmount());
  });

  it("plan 480 (Codex code review, 3): only in sight: the horizon inside the feed's pane rises; scrolled out of it, or the window hidden, it's simply there", async () => {
    Element.prototype.getAnimations = () => [];
    Element.prototype.animate = (() => ({})) as unknown as Element["animate"];
    const rect = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 800, width: 800, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    let skyTop = 200;
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.hasAttribute("data-keep-scroll")) return rect(0, 600);
      if (this.getAttribute("data-testid") === "wm-clear") return rect(skyTop, 210);
      return real.call(this);
    };
    let hidden = false;
    const visibility = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (hidden ? "hidden" : "visible"));
    const clearing = async () => {
      rose.skies = [];
      useList.setState({ items: [], loading: false });
      useToday.setState({ rows: [], answered: true, answeredDay: dayKeyOf(Date.now()), counts: { ...zero, today: 1 }, comingUp: 0, moments: [] });
      const root = await draw();
      await act(async () => useToday.setState({ counts: zero }));
      act(() => root.unmount());
      return rose.skies.length;
    };
    try {
      expect(await clearing()).toBe(1);
      // drawn by the virtualizer's overscan, below the pane's bottom
      skyTop = 700;
      expect(await clearing()).toBe(0);
      skyTop = 200;
      hidden = true;
      expect(await clearing()).toBe(0);
    } finally {
      Element.prototype.getBoundingClientRect = real;
      visibility.mockRestore();
    }
  });

  it("plan 480 (Codex's critique): another space's first answer isn't a clearing, and under a page it's simply there", async () => {
    rose.skies = [];
    Element.prototype.getAnimations = () => [];
    Element.prototype.animate = (() => ({})) as unknown as Element["animate"];
    useList.setState({ items: [], loading: false, itemsKey: "today:work" });
    useToday.setState({ rows: [], answered: true, answeredDay: dayKeyOf(Date.now()), counts: { ...zero, today: 1 }, comingUp: 0, moments: [] });
    const root = await draw();
    // the space switched: its list and its counts come in one commit
    await act(async () => {
      useList.setState({ itemsKey: "today:home" });
      useToday.setState({ counts: zero });
    });
    expect(rose.skies).toEqual([]);
    act(() => root.unmount());
    // busy, then done while the feed is under a page (inert)
    host.setAttribute("inert", "");
    useToday.setState({ counts: { ...zero, today: 1 } });
    const covered = await draw();
    await act(async () => useToday.setState({ counts: zero }));
    expect(rose.skies).toEqual([]);
    host.removeAttribute("inert");
    act(() => covered.unmount());
  });

  it("Codex code review: an answer for another day (yesterday's, before midnight's reload) counts nothing", async () => {
    useList.setState({ items: [], loading: false });
    useToday.setState({ rows: [], answered: true, answeredDay: dayKeyOf(Date.now() - DAY), counts: zero, comingUp: 0, moments: [] });
    const root = await draw();
    expect(host.querySelector("[data-testid=wm-clear]")).not.toBeNull();
    expect(host.querySelector("[data-testid=wm-clear-day]")).toBeNull();
    expect(localStorage.getItem("terno.whatMatters.clearDays")).toBeNull();
    act(() => root.unmount());
  });
});

describe("plan 324: one list, no headings, the pills after the open part", () => {
  const row = (id: number, group: string, threadId = id) => ({ id: `${group}:${id}`, threadId, group }) as never;
  const digest = { id: "digest", threadId: 0 } as never;
  const shape = (rows: never[], clear = false) => drawn(rows, clear).map((d) => (d.type === "item" || d.type === "digest" ? d.key : d.type));

  it("the groups' rows in their order, then the digest, then the pills, then Coming up's rows and the history", () => {
    expect(shape([row(1, "missed"), row(2, "today"), row(3, "waiting"), row(4, "day:2026-12-03"), digest, row(5, "coming:2026-12-20"), row(6, "history")])).toEqual(["missed:1", "today:2", "waiting:3", "day:2026-12-03:4", "digest", "pills", "coming:2026-12-20:5", "history:6"]);
  });

  it("always one pills entry: after the rows when nothing opens below them, before the history alone, under the horizon", () => {
    expect(shape([row(1, "today")])).toEqual(["today:1", "pills"]);
    expect(shape([row(1, "history")])).toEqual(["pills", "history:1"]);
    expect(shape([], true)).toEqual(["clear", "pills"]);
    expect(drawn([row(1, "today"), row(2, "coming:2026-12-20"), row(3, "history")], false).filter((d) => d.type === "pills")).toHaveLength(1);
  });

  it("under the horizon with nothing else open, the automated row and the pills are centred; what opens below them never moves them", () => {
    const centred = (rows: never[], clear: boolean) => drawn(rows, clear).flatMap((d) => (d.type === "digest" || d.type === "pills" ? [`${d.type}:${d.centred}`] : []));
    expect(centred([digest], true)).toEqual(["digest:true", "pills:true"]);
    expect(centred([digest, row(1, "coming:2026-12-20"), row(2, "history")], true)).toEqual(["digest:true", "pills:true"]);
    expect(centred([], true)).toEqual(["pills:true"]);
    // an item ahead in the open part, or no horizon: on the column's edge
    expect(centred([row(1, "day:2026-12-03"), digest], true)).toEqual(["digest:false", "pills:false"]);
    expect(centred([digest], false)).toEqual(["digest:false", "pills:false"]);
  });

  it("Codex's critique, 8: a held row keeps its place by the final order (a held Coming up row after the pills, a held open row before)", () => {
    const held = (id: number, group: string) => ({ id: `${group}:${id}`, threadId: id, group, held: true }) as never;
    expect(shape([row(1, "today"), held(2, "coming:2026-12-20"), row(3, "history")])).toEqual(["today:1", "pills", "coming:2026-12-20:2", "history:3"]);
    expect(shape([row(1, "today"), held(2, "waiting"), row(3, "history")])).toEqual(["today:1", "waiting:2", "pills", "history:3"]);
  });
});

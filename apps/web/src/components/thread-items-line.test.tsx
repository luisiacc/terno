// @vitest-environment jsdom
/**
 * The reader's line (plan 210) and a waiting row's (plan 216): its layout and controls; plan 357, Later the one way to move
 * an item (Change… went).
 */
import type { DatedRow, ThreadDetail } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(async () => ({ undoId: "s1" })), on: vi.fn(() => () => {}), connectionVersion: 1 } }));

const { client } = await import("~/rpc/connection");
const { default: ThreadItems } = await import("./thread-items");
const { useDoneHere } = await import("~/state/today");
const { resetSnacks } = await import("~/lib/snack");

const DAY = 86_400_000;
const NOW = Date.now();
const local = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const row = (over: Partial<DatedRow> = {}): DatedRow =>
  ({ id: 4, threadId: 7, messageId: 1, item: 0, kind: "respond", text: "Send Elena the signed slip", quote: "", senderKey: "s", dueDay: local(NOW + 3 * DAY), dueAt: NOW + 3 * DAY, timed: false, dated: true, actAt: NOW - 1, deferredUntil: null, arrivedAt: NOW - 1, state: "open", closedReason: null, closedAt: null, fromScan: false, revision: 2, model: null, provider: null, createdAt: NOW - 1, ...over }) as DatedRow;
const detail = { thread: { id: 7, inTrash: false, inSpam: false }, messages: [] } as unknown as ThreadDetail;
const model = (r: DatedRow, open = r.state === "open") => ({ top: { key: `dated:${r.id}`, ref: { source: "dated" as const, id: r.id }, open, missed: false, dueAt: r.dueAt, source: "dated" as const, row: r }, others: [], targeted: true, waiting: null, waitingRow: null, ready: true, shown: true, setShown: () => {} });

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLElement;
async function render(r: DatedRow, open?: boolean) {
  if (!root) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(<ThreadItems detail={detail} items={model(r, open)} />));
}
const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

beforeEach(() => {
  useDoneHere.setState({ threadId: null, keys: new Set() });
  setLocale("en", en);
  vi.mocked(client.call).mockClear();
  resetSnacks();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

describe("one item alone (plan 355, iteration 4: a row as several are)", () => {
  it("its tick, its words and ⋯, nothing else on the line; a proposal the backend holds offers nothing; a history line says what happened", async () => {
    await render(row());
    const li = q("thread-dated-item")!;
    expect(li.dataset.state).toBe("live");
    expect([...li.querySelectorAll("[role=checkbox], button")].map((b) => (b as HTMLElement).dataset.testid)).toEqual(["thread-dated-done", "thread-dated-done-button", "thread-dated-more"]);
    expect(q("thread-dated-later")).toBeNull();
    // plan 357 (Codex code review): a proposal the backend still holds offers nothing: Later is the one way to move it
    await render(row({ changedAt: NOW - DAY, proposal: { dueDay: "2026-12-31", dueAt: NOW + 5 * DAY, timed: false, by: "Elena Ruiz", messageId: 9, at: NOW } }));
    expect(q("thread-dated-proposal")).toBeNull();
    expect(host.textContent).not.toMatch(/\bUse\b|says .* now/u);
    // a history line opened: what happened, at the row's end, nothing to tick
    await render(row({ state: "done", closedAt: NOW }), false);
    expect(q("thread-dated-outcome")).not.toBeNull();
    expect(q("thread-dated-done")).toBeNull();
  });
});

describe("plan 216: the open waiting row's line in the reader", () => {
  const reply = { since: NOW - 2 * DAY, rev: 3, message: 90 };
  const thread = { id: 7, fromName: "Lucas Fajardo", fromEmail: "lucas@iuspro.test", subject: "IusPro - Colombia", lastDate: NOW - 2 * DAY, waitingSince: NOW - 2 * DAY };
  const waitingRow = (held = false) => ({
    id: "waiting:7" as const,
    threadId: 7,
    entry: { id: "waiting:7" as const, thread, why: { kind: "waiting" as const, wrote: true, reply } },
    ...(held ? { held: true } : { task: { kind: "waiting" as const, threadId: 7, since: reply.since, message: 90, rev: 3, name: "Lucas Fajardo", noDay: true as const } }),
  });
  const waitingModel = (o: { held?: boolean; beside?: DatedRow } = {}) => ({
    ...model(o.beside ?? row()),
    top: null,
    others: o.beside ? [model(o.beside).top] : [],
    waiting: "top" as const,
    waitingRow: waitingRow(o.held) as never,
    targeted: false,
  });
  const show = async (m: ReturnType<typeof waitingModel>) => {
    if (!root) {
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
    }
    await act(async () => root!.render(<ThreadItems detail={detail} items={m as never} />));
  };

  it("says who is waiting and since when, its tick and ⋯ named for a screen reader; ⋯'s Remove is the row's act", async () => {
    await show(waitingModel());
    expect(q("thread-dated-item")?.dataset.source).toBe("waiting");
    expect(q("thread-dated-text")?.textContent).toMatch(/^Lucas Fajardo is waiting on your reply\u00a0·\u00a0since /u);
    expect([...q("thread-dated-item")!.querySelectorAll("[role=checkbox], button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Done: Lucas Fajardo", "Done: Lucas Fajardo", "More: Lucas Fajardo"]);
    await act(async () => q("thread-dated-more")!.click());
    await act(async () => document.querySelector<HTMLElement>("[data-testid=thread-dated-menu-dismiss]")!.click());
    expect(vi.mocked(client.call)).toHaveBeenCalledWith("today.waitingAct", { threadId: 7, since: reply.since, message: 90, rev: 3, action: "remove" });
  });

  it("plan 355: with an item beside it, a row each, the waiting row first with no Hand to…; a row held after an act elsewhere shows nothing", async () => {
    await show(waitingModel({ beside: row() }));
    const rows = [...document.querySelectorAll<HTMLElement>("[data-testid=thread-dated-item]")];
    expect(rows.map((r) => r.dataset.source)).toEqual(["waiting", "dated"]);
    expect(rows[0]!.querySelector("[data-testid=thread-dated-text]")!.textContent).toMatch(/^Lucas Fajardo is waiting on your reply/u);
    expect([...rows[0]!.querySelectorAll("[role=checkbox], button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Done: Lucas Fajardo", "Done: Lucas Fajardo", "More: Lucas Fajardo"]);
    // its ⋯: Later and Remove, never Hand to… (Codex code review, #12)
    await act(async () => rows[0]!.querySelector<HTMLButtonElement>("[data-testid=thread-dated-more]")!.click());
    const menu = document.querySelector("[data-testid=thread-dated-menu]")!;
    expect([...menu.querySelectorAll("[data-testid^=thread-dated-menu-]")].map((e) => (e as HTMLElement).dataset.testid)).toEqual(["thread-dated-menu-later", "thread-dated-menu-later-note", "thread-dated-menu-dismiss", "thread-dated-menu-keeps"]);
    await act(async () => document.querySelector<HTMLElement>("[data-testid=thread-dated-menu-dismiss]")!.click());
    expect(vi.mocked(client.call)).toHaveBeenCalledWith("today.waitingAct", { threadId: 7, since: reply.since, message: 90, rev: 3, action: "remove" });
    await act(async () => rows[0]!.querySelector<HTMLElement>("[data-testid=thread-dated-done]")!.click());
    expect(vi.mocked(client.call)).toHaveBeenCalledWith("today.waitingAct", { threadId: 7, since: reply.since, message: 90, rev: 3, action: "done" });
    // done here: the row held after it shows nothing of its own; the card, with nothing left to do, goes
    await show(waitingModel({ held: true }));
    await vi.waitFor(() => expect(q("thread-dated")).toBeNull());
    // held with an item beside it: the item's line still shows (Codex code review, #5)
    await show(waitingModel({ held: true, beside: row() }));
    expect([...document.querySelectorAll<HTMLElement>("[data-testid=thread-dated-item]")].map((r) => r.dataset.source)).toEqual(["dated"]);
  });
});

describe("plan 216 (Codex code review, #4): a line that goes holding the focus", () => {
  it("leaves the keys on the feed's open row, whenever it goes (an item's line replaced by the waiting line once the act's reply comes)", async () => {
    const { setApp } = await import("~/state/app");
    const { useFeedRow } = await import("~/state/today");
    const feedHost = document.createElement("section");
    feedHost.dataset.testid = "wm-feed";
    feedHost.innerHTML = `<div data-row-id="waiting:7"><button data-testid="wm-item-open">row</button></div>`;
    document.body.append(feedHost);
    setApp({ today: true });
    useFeedRow.setState({ opened: "waiting:7" });
    try {
      await render(row());
      q("thread-dated-done")!.focus();
      expect(document.activeElement).toBe(q("thread-dated-done"));
      // later, the reply: the item's line goes, the waiting line leads
      const waiting = { ...model(row()), top: null, waiting: "top" as const, waitingRow: { id: "waiting:7", threadId: 7, entry: { id: "waiting:7", thread: { id: 7, fromName: "Lucas", fromEmail: "l@x.test", subject: "S", lastDate: NOW }, why: { kind: "waiting", wrote: true } }, task: { kind: "waiting", threadId: 7, since: NOW, message: 1, rev: 0, name: "Lucas", noDay: true } } as never };
      await act(async () => root!.render(<ThreadItems detail={detail} items={waiting} />));
      await vi.waitFor(() => expect(document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id")).toBe("waiting:7"));
    } finally {
      setApp({ today: false });
      useFeedRow.setState({ opened: null });
    }
  });
});

describe("plan 355: a line that goes never having had the focus", () => {
  it("leaves the page's focus alone (the card re-read as j and k walk the feed): the keys stay on the row they're on", async () => {
    const { setApp } = await import("~/state/app");
    const { useFeedRow } = await import("~/state/today");
    const feedHost = document.createElement("section");
    feedHost.dataset.testid = "wm-feed";
    feedHost.innerHTML = `<div data-row-id="dated:4"><button data-testid="wm-item-open">row</button></div>`;
    document.body.append(feedHost);
    setApp({ today: true });
    useFeedRow.setState({ opened: "dated:4" });
    try {
      await render(row());
      (document.activeElement as HTMLElement | null)?.blur();
      // its item settled elsewhere: the row leaves, the card (nothing left) folds and goes, unmounting the row
      await act(async () => root!.render(<ThreadItems detail={detail} items={{ ...model(row()), top: null } as never} />));
      await vi.waitFor(() => expect(q("thread-dated-item")).toBeNull());
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      expect(document.activeElement).toBe(document.body);
    } finally {
      feedHost.remove();
      setApp({ today: false });
      useFeedRow.setState({ opened: null });
    }
  });
});

describe("plan 216 (Codex code review, round 2): the line going while its menu holds the focus", () => {
  it("leaves the keys on the feed's open row, not the page", async () => {
    const { setApp } = await import("~/state/app");
    const { useFeedRow } = await import("~/state/today");
    const feedHost = document.createElement("section");
    feedHost.dataset.testid = "wm-feed";
    feedHost.innerHTML = `<div data-row-id="waiting:7"><button data-testid="wm-item-open">row</button></div>`;
    document.body.append(feedHost);
    setApp({ today: true, view: "all" });
    useFeedRow.setState({ opened: "waiting:7" });
    try {
      await render(row());
      q("thread-dated-more")!.focus();
      await act(async () => q("thread-dated-more")!.click());
      const preset = await vi.waitFor(() => {
        const item = document.querySelector<HTMLElement>("[data-testid=thread-dated-menu] [role=menuitem]");
        expect(item).toBeTruthy();
        return item!;
      });
      preset.focus();
      expect(document.activeElement).toBe(preset);
      // its row acted on: the reader shows nothing for it any more
      await act(async () => root!.render(<ThreadItems detail={detail} items={{ ...model(row()), top: null, ready: true } as never} />));
      await vi.waitFor(() => expect(document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id")).toBe("waiting:7"));
    } finally {
      setApp({ today: false });
      useFeedRow.setState({ opened: null });
    }
  });
});

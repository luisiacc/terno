// @vitest-environment jsdom
import type { DigestRow } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = function () {};
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));

// the page reads its row from the backend: whatever the test says it is now
let served: DigestRow | null = null;
// the archive's answer, when the page asks for one
let archived = { undoId: 5 as number | null, archived: 0, archivedIds: [] as number[], changed: 0, spared: 0 };
let undoFails = false;
// plan 166: what the list's cap dropped, when the page says a sender isn't a newsletter
let evicted: { id: string; email: string; name: string; at: number }[] = [];
const calls: { method: string; params: unknown }[] = [];
// plan 286: what the page listens for, so a test can have the backend say the digest changed
const listeners = new Map<string, () => void>();
vi.mock("~/rpc/connection", () => ({
  client: {
    call: vi.fn(async (method: string, params: unknown) => {
      calls.push({ method, params });
      if (method === "today.digestArchive") return archived;
      if (method === "today.notNewsletter") return { added: (params as { senders: object[] }).senders.map((e, n) => ({ ...e, id: `e${7 + n}`, at: 7 })), evicted: evicted };
      if (method === "today.notNewslettersUndo") return { restored: 1 };
      if (method === "today.newsletterAgain") return { removed: { email: (params as { email: string }).email, name: "x", at: 7 } };
      if (method === "threads.undo") {
        if (undoFails) throw new Error("That can no longer be undone.");
        return { restored: 1 };
      }
      return served;
    }),
    on: (event: string, fn: () => void) => {
      listeners.set(event, fn);
      return () => listeners.delete(event);
    },
    connectionVersion: 1,
  },
}));

const { default: DigestPage } = await import("./digest-page");
const { useToday } = await import("~/state/today");
const { dismissSnack: dismissSnackNow, undoNow, useSnack } = await import("~/lib/snack");
const { getApp } = await import("~/state/app");
const { digestKeys } = await import("~/state/today");

/** plan 162: the page's own Undo shows once the snack carrying the same one is gone: the snack goes, then it's pressed */
async function undoInline() {
  await act(async () => dismissSnackNow());
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-undo]")!.click());
}

const item = (id: number) => ({ threadId: id, messageId: id, lastDate: 1, messageCount: 1, from: `Sender ${id}`, fromEmail: `news@sender${id}.test`, subject: `Issue ${id}`, line: `Line ${id}` });
const digestOf = (day: string, automated = false): DigestRow => ({ day, state: "ready", automated, items: [1, 2, 3].map(item), liveIds: [1, 2, 3], model: "m" });

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
const ticks = () => [...host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")].map((b) => b.getAttribute("aria-checked") === "true" || b.hasAttribute("data-checked"));
const page = () => host.querySelector<HTMLElement>("[data-testid=digest-page]")!;
/** ai-r03: the pane scrolls, not the page in it (the page had no height to scroll in) */
const scroller = () => host.querySelector<HTMLElement>("[data-testid=digest-scroller]")!;
async function show(row: DigestRow | null, place: "page" | "column" = "page") {
  served = row;
  await act(async () => useToday.setState({ digest: row }));
  await act(async () => root.render(<DigestPage key={Math.random()} place={place} />));
}
const unmount = () => act(() => root.render(<></>));

beforeEach(() => useToday.setState({ pick: null, digest: null, notNewsletters: new Set(), takenAway: new Set() }));

it("plan 161: what was unticked, and where it was scrolled, survive opening a source (the page unmounting)", async () => {
  await show(digestOf("2026-10-22"));
  expect(ticks()).toEqual([true, true, true]);
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[1]!.click());
  expect(ticks()).toEqual([true, false, true]);
  await act(async () => {
    scroller().scrollTop = 140;
    scroller().dispatchEvent(new Event("scroll"));
  });
  await unmount();
  await show(digestOf("2026-10-22"));
  expect(ticks()).toEqual([true, false, true]);
  expect(scroller().scrollTop).toBe(140);
  // pass 2: the button says what goes, the line what stays
  expect(host.querySelector("[data-testid=digest-archive]")!.textContent).toBe("Archive 2");
  expect(host.querySelector("[data-testid=digest-count]")!.textContent).toContain("2 to archive · 1 stays in Inbox");
});

it("plan 161 (Codex review): a new day starts afresh, its scroll too; automated mail's picks don't turn into the digest's", async () => {
  await show(digestOf("2026-10-22"));
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[0]!.click());
  await act(async () => {
    scroller().scrollTop = 200;
    scroller().dispatchEvent(new Event("scroll"));
  });
  // the next day's arrives while the page is open
  served = digestOf("2026-10-23");
  await act(async () => useToday.setState({ digest: served }));
  expect(ticks()).toEqual([true, true, true]);
  expect(scroller().scrollTop).toBe(0);
  // automated mail picked (ticked) one; the same day as a digest isn't the inverse of that
  await unmount();
  await show(digestOf("2026-10-24", true));
  expect(ticks()).toEqual([false, false, false]);
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[0]!.click());
  expect(ticks()).toEqual([true, false, false]);
  await unmount();
  await show(digestOf("2026-10-24"));
  expect(ticks()).toEqual([true, true, true]);
});

/** a click with Shift held, as the pointer sends it */
const shiftClick = (n: number) => act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[n]!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true })));

it("Shift with a tick gives the rows from the last one ticked to it that row's new state, either way, in both pages", async () => {
  const five = (automated: boolean): DigestRow => ({ ...digestOf("2026-10-25", automated), items: [1, 2, 3, 4, 5].map(item), liveIds: [1, 2, 3, 4, 5] });
  await show(five(true));
  // nothing ticked before: Shift alone is one tick
  await shiftClick(3);
  expect(ticks()).toEqual([false, false, false, true, false]);
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[0]!.click());
  await shiftClick(2);
  expect(ticks()).toEqual([true, true, true, true, false]);
  // upward, and unticking: from the last one pressed (row 3) to row 2, whatever each was
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[4]!.click());
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[4]!.click());
  await shiftClick(1);
  expect(ticks()).toEqual([true, false, false, false, false]);
  // a digest starts ticked; its opened row stays out of a range (as Tick all leaves it) unless it's the one pressed
  await unmount();
  await show({ ...five(false), liveIds: [1, 2, 4, 5], readIds: [3] });
  expect(ticks()).toEqual([true, true, false, true, true]);
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[0]!.click());
  await shiftClick(4);
  expect(ticks()).toEqual([false, false, false, false, false]);
  await shiftClick(1);
  expect(ticks()).toEqual([false, true, false, true, true]);
});

const states = () => [...host.querySelectorAll<HTMLElement>("[data-testid=digest-item]")].map((li) => `${li.dataset.state}:${li.querySelector("[data-testid=digest-state]")?.textContent ?? ""}`);

it("pass 2: each row says what it is; what was opened isn't counted, and the button's count is what goes", async () => {
  await show({ ...digestOf("2026-10-22"), liveIds: [1, 3], readIds: [2] });
  expect(states()).toEqual(["archive:", "opened:Opened · stays in Inbox", "archive:"]);
  expect(host.querySelector("[data-testid=digest-archive]")!.textContent).toBe("Archive 2");
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[2]!.click());
  expect(states()).toEqual(["archive:", "opened:Opened · stays in Inbox", "keep:Stays in Inbox"]);
  expect(host.querySelector("[data-testid=digest-count]")!.textContent).toContain("1 to archive · 2 stay in Inbox");
  expect(host.querySelector("[data-testid=digest-archive]")!.textContent).toBe("Archive 1");
  // the tick is a 24 px control itself, not a pseudo-element around a 16 px box
  expect(host.querySelector("[data-testid=digest-tick]")!.className).toContain("size-6");
});

it("plan 162 (after ai162-r02): opening one keeps it at once, before the backend's read mark, and the keys on the page are the list's", async () => {
  // the backend still calls all three unread and live: the read mark lands after the reader's dwell
  await show(digestOf("2026-10-22"));
  // opened afresh, the page has the keys: its first row is the cursor
  expect(document.activeElement?.getAttribute("data-digest-open")).toBe("1");
  const { digestKeys } = await import("~/state/today");
  expect(digestKeys.current!.has()).toBe(true);
  await act(async () => digestKeys.current!.step(1));
  expect(document.activeElement?.getAttribute("data-digest-open")).toBe("2");
  // x unticks the cursor's row, and ticks it again
  await act(async () => digestKeys.current!.toggle());
  expect(ticks()).toEqual([true, false, true]);
  await act(async () => digestKeys.current!.toggle());
  expect(ticks()).toEqual([true, true, true]);
  // Enter opens it: read at once (not after the reader's dwell), and kept whichever way the page is come back to
  calls.length = 0;
  await act(async () => digestKeys.current!.open());
  expect(calls.filter((c) => c.method === "threads.act").map((c) => c.params)).toEqual([{ threadIds: [2], action: "markRead" }]);
  await unmount();
  await show(digestOf("2026-10-22"));
  expect(states()).toEqual(["archive:", "opened:Opened · stays in Inbox", "archive:"]);
  expect(host.querySelector("[data-testid=digest-archive]")!.textContent).toBe("Archive 2");
  expect(host.querySelector("[data-testid=digest-count]")!.textContent).toContain("2 to archive · 1 stays in Inbox");
  // back on the row it was opened from; it starts unticked (opened is read and stays, plan 145), and plan 235: the person can
  // tick it, and x does too
  expect(document.activeElement?.getAttribute("data-digest-open")).toBe("2");
  expect(host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[1]!.hasAttribute("data-disabled")).toBe(false);
  await act(async () => digestKeys.current!.toggle());
  expect(states()).toEqual(["archive:", "archive:", "archive:"]);
  await act(async () => digestKeys.current!.toggle());
  expect(ticks()).toEqual([true, false, true]);
  // Untick all takes it off too; a digest's Tick all leaves it out (its hint: any you open stay)
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[1]!.click());
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-tick-all]")!.click());
  expect(ticks()).toEqual([false, false, false]);
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-tick-all]")!.click());
  expect(ticks()).toEqual([true, false, true]);
  // ticked by the person, Archive takes it and says it was read, so the backend lets it go
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[1]!.click());
  calls.length = 0;
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-archive]")!.click());
  const sent = (calls.find((c) => c.method === "today.digestArchive")!.params as { items: { threadId: number; read?: true }[] }).items;
  expect(sent.map((i) => [i.threadId, i.read])).toEqual([[1, undefined], [2, true], [3, undefined]]);
});

it("plan 235: a digest's unread row unticked, then read elsewhere, stays unticked", async () => {
  await show(digestOf("2026-10-22"));
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[0]!.click());
  await act(async () => useToday.setState({ digest: { ...digestOf("2026-10-22"), liveIds: [2, 3], readIds: [1] } }));
  expect(states()).toEqual(["opened:Opened · stays in Inbox", "archive:", "archive:"]);
});

it("plan 235 (Codex review): a digest's opened row the person ticks or unticks keeps that choice when marked unread", async () => {
  await show(digestOf("2026-10-22"));
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[0]!.click());
  await act(async () => useToday.setState({ digest: { ...digestOf("2026-10-22"), liveIds: [2, 3], readIds: [1] } }));
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[0]!.click());
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[1]!.click());
  await act(async () => useToday.setState({ digest: { ...digestOf("2026-10-22"), liveIds: [3], readIds: [1, 2] } }));
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[1]!.click());
  expect(ticks()).toEqual([true, true, true]);
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[1]!.click());
  await act(async () => useToday.setState({ digest: digestOf("2026-10-22") }));
  expect(ticks()).toEqual([true, false, true]);
});

it("plan 235 (Codex review): a digest of opened rows only can Untick all what the person ticked", async () => {
  await show({ ...digestOf("2026-10-22"), liveIds: [], readIds: [1, 2, 3] });
  expect(host.querySelector("[data-testid=digest-tick-all]")).toBeNull();
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[0]!.click());
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-tick-all]")!.click());
  expect(ticks()).toEqual([false, false, false]);
});

describe("plan 235: Automated mail", () => {
  const automatedRow = (over: Partial<DigestRow> = {}): DigestRow => ({ ...digestOf("2026-10-25", true), ...over });
  const tick = (n: number) => act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[n]!.click());
  const menuOn = async (n: number) => {
    const row = host.querySelectorAll<HTMLElement>("[data-testid=digest-item]")[n]!;
    await act(async () => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 2 })));
    return vi.waitFor(() => {
      const menu = document.querySelector<HTMLElement>("[data-testid=digest-item-menu]");
      expect(menu).not.toBeNull();
      return menu!;
    });
  };
  const closeMenu = () => act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  const labels = (menu: HTMLElement) => [...menu.querySelectorAll("[role=menuitem]")].map((e) => e.textContent);

  it("an opened row ticks; a page of opened rows only can tick them all; a tick held through Mark unread stays", async () => {
    await show(automatedRow({ liveIds: [], readIds: [1, 2, 3] }));
    expect(states()).toEqual(["opened:Opened · stays in Inbox", "opened:Opened · stays in Inbox", "opened:Opened · stays in Inbox"]);
    // plan 457: at rest, how many there are
    expect(host.querySelector("[data-testid=digest-count]")!.textContent).toBe("3 messages");
    await tick(0);
    expect(ticks()).toEqual([true, false, false]);
    expect(host.querySelector("[data-testid=digest-count]")!.textContent).toBe("1 of 3 selected");
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-tick-all]")!.click());
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-tick-all]")!.click());
    expect(ticks()).toEqual([true, true, true]);
    // marked unread elsewhere: the person's tick stays
    await act(async () => useToday.setState({ digest: automatedRow({ liveIds: [1], readIds: [2, 3] }) }));
    expect(ticks()).toEqual([true, true, true]);
  });

  it("the row's menu: Open, Archive and Hide sender for the row; on one of several ticked, for the ticked rows", async () => {
    await show(automatedRow({ liveIds: [1, 3, 4], readIds: [2], items: [1, 2, 3, 4].map((id) => ({ ...item(id), ...(id === 4 ? { fromEmail: "news@sender1.test" } : {}) })) }));
    expect(host.querySelector("[data-testid=digest-item]")!.hasAttribute("data-context-menu")).toBe(true);
    // no row control: nothing here said these are newsletters
    expect(host.querySelectorAll("[data-testid=digest-not-newsletter]")).toHaveLength(0);
    let menu = await menuOn(1);
    expect(labels(menu)).toEqual(["Open", "Archive", "Hide sender"]);
    // Hide's help: it says the sender's mail to come stays out too, read with the row; a click on it hides nothing
    const hide = menu.querySelector<HTMLElement>("[data-testid=digest-menu-hide]")!;
    expect(document.getElementById(hide.getAttribute("aria-describedby")!)!.textContent).toBe("Mail from this sender stops showing here, now and in the future. It stays in your Inbox. Let it back in from Settings → What matters → Once a day.");
    calls.length = 0;
    await act(async () => hide.querySelector<HTMLElement>("[data-testid=digest-menu-hide-help]")!.click());
    expect(calls.filter((c) => c.method === "today.notNewsletter")).toEqual([]);
    expect(host.querySelectorAll("[data-testid=digest-item]")).toHaveLength(4);
    expect(document.querySelector("[data-testid=digest-item-menu]")).not.toBeNull();
    // Codex review: the keys reaching the row show it too, and a click on the tooltip itself hides nothing either
    const archiveItem = menu.querySelector<HTMLElement>("[data-testid=digest-menu-archive]")!;
    await act(async () => archiveItem.focus());
    await act(async () => archiveItem.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(document.activeElement).toBe(hide);
    const tip = await vi.waitFor(() => {
      const el = document.querySelector<HTMLElement>("[data-slot=tooltip-content]");
      expect(el?.textContent).toContain("now and in the future");
      return el!;
    });
    await act(async () => tip.click());
    expect(calls.filter((c) => c.method === "today.notNewsletter")).toEqual([]);
    expect(host.querySelectorAll("[data-testid=digest-item]")).toHaveLength(4);
    await act(async () => menu.querySelector<HTMLElement>("[data-testid=digest-menu-open]")!.focus());
    await vi.waitFor(() => expect(document.querySelector("[data-slot=tooltip-content]")).toBeNull());
    // Archive on the unticked opened row: that row alone, read, the ticks as they were
    calls.length = 0;
    await act(async () => menu.querySelector<HTMLElement>("[data-testid=digest-menu-archive]")!.click());
    const sent = (calls.find((c) => c.method === "today.digestArchive")!.params as { items: { threadId: number; read?: true }[] }).items;
    expect(sent.map((i) => [i.threadId, i.read])).toEqual([[2, true]]);
    await closeMenu();
    await tick(0);
    await tick(3);
    menu = await menuOn(0);
    expect(labels(menu)).toEqual(["Open", "Archive 2", "Hide sender"]);
    await closeMenu();
    // on an unticked row it's that row's
    menu = await menuOn(2);
    expect(labels(menu)).toEqual(["Open", "Archive", "Hide sender"]);
    await closeMenu();
    await tick(2);
    menu = await menuOn(2);
    expect(labels(menu)).toEqual(["Open", "Archive 3", "Hide 2 senders"]);
    await closeMenu();
  });

  it("Hide senders: the ticked rows' senders, every row of theirs, in one call; Undo brings them back with their ticks", async () => {
    const one = { ...digestOf("2026-10-25", true), items: [1, 2, 3, 4].map((id) => ({ ...item(id), ...(id === 4 ? { fromEmail: "news@sender1.test" } : {}) })), liveIds: [1, 2, 3, 4] };
    await show(one);
    await tick(0);
    await tick(1);
    expect(host.querySelector("[data-testid=digest-hide]")!.textContent).toBe("Hide 2 senders");
    calls.length = 0;
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-hide]")!.click());
    expect(host.querySelectorAll("[data-testid=digest-item]")).toHaveLength(1);
    expect(calls.filter((c) => c.method === "today.notNewsletter").map((c) => c.params)).toEqual([{ senders: [{ email: "news@sender1.test", name: "Sender 1" }, { email: "news@sender2.test", name: "Sender 2" }] }]);
    expect(useSnack.getState().current!.message).toBe("2 senders won't show in Automated mail");
    await act(async () => undoNow(useSnack.getState().current!.action!.undo!));
    expect(calls.find((c) => c.method === "today.notNewslettersUndo")!.params).toEqual({ remove: [{ email: "news@sender1.test", id: "e7" }, { email: "news@sender2.test", id: "e8" }], restore: [] });
    await act(async () => useToday.setState({ digest: one }));
    expect(ticks()).toEqual([true, true, false, false]);
  });

  it("a row with no sender address offers no Hide, and isn't sent with the others", async () => {
    await show(automatedRow({ items: [1, 2, 3].map((id) => ({ ...item(id), ...(id === 2 ? { fromEmail: "" } : {}) })) }));
    const menu = await menuOn(1);
    expect(labels(menu)).toEqual(["Open", "Archive"]);
    await closeMenu();
    await tick(1);
    expect(host.querySelector("[data-testid=digest-hide]")).toBeNull();
    await tick(2);
    expect(host.querySelector("[data-testid=digest-hide]")!.textContent).toBe("Hide sender");
    calls.length = 0;
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-hide]")!.click());
    expect(calls.find((c) => c.method === "today.notNewsletter")!.params).toEqual({ senders: [{ email: "news@sender3.test", name: "Sender 3" }] });
    expect(useSnack.getState().current!.message).toBe("Sender 3 won't show in Automated mail");
  });
});

it("plan 162 (after ai162-r02, Codex review): opened here, then archived elsewhere, it says archived, not that it stays", async () => {
  await show(digestOf("2026-10-22"));
  const { digestKeys } = await import("~/state/today");
  await act(async () => digestKeys.current!.step(1));
  await act(async () => digestKeys.current!.open());
  await unmount();
  // archived in another window meanwhile: out of the Inbox, and not among the read ones still there
  await show({ ...digestOf("2026-10-22"), liveIds: [1, 3], readIds: [] });
  expect(states()).toEqual(["archive:", "archived:Archived", "archive:"]);
  expect(host.querySelector("[data-testid=digest-count]")!.textContent).toContain("2 to archive");
  expect(host.querySelector("[data-testid=digest-count]")!.textContent).not.toContain("stay");
});

it("pass 2: after Archive, what it archived leaves the page, the rest stays under its own heading, and Undo ends it", async () => {
  calls.length = 0;
  archived = { undoId: 5, archived: 2, archivedIds: [1, 3], changed: 0, spared: 0 };
  await show(digestOf("2026-10-22"));
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[1]!.click());
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-archive]")!.click());
  expect((calls.find((c) => c.method === "today.digestArchive")!.params as { items: { threadId: number }[] }).items.map((i) => i.threadId)).toEqual([1, 3]);
  // the backend's answer: two gone, one kept
  served = { ...digestOf("2026-10-22"), liveIds: [2], readIds: [] };
  await act(async () => useToday.setState({ digest: served }));
  expect(host.querySelector("[data-testid=digest-done]")!.textContent).toBe("Archived 2 newsletters.");
  expect(host.querySelector("[data-testid=digest-still-here]")).not.toBeNull();
  expect(states()).toEqual(["keep:Stays in Inbox"]);
  expect(host.querySelector("[data-testid=digest-archive]")).toBeNull();
  // it outlives the page, as the rest of the pick does
  await unmount();
  await show(served);
  expect(states()).toEqual(["keep:Stays in Inbox"]);
  await undoInline();
  await vi.waitFor(() => expect(host.querySelector("[data-testid=digest-done]")).toBeNull());
  served = digestOf("2026-10-22");
  await act(async () => useToday.setState({ digest: served }));
  expect(states()).toEqual(["archive:", "keep:Stays in Inbox", "archive:"]);
});

it("plan 162: one Undo at a time: the page's waits for the snack carrying the same one to go", async () => {
  archived = { undoId: 11, archived: 1, archivedIds: [1], changed: 0, spared: 0 };
  await show(digestOf("2026-10-22"));
  for (const i of [1, 2]) await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[i]!.click());
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-archive]")!.click());
  expect(host.querySelector("[data-testid=digest-done]")).not.toBeNull();
  expect(host.querySelector("[data-testid=digest-undo]")).toBeNull();
  await act(async () => dismissSnackNow());
  expect(host.querySelector("[data-testid=digest-undo]")).not.toBeNull();
});

it("plan 162: Tick all and Untick all reset the ticks at once, both ways", async () => {
  await show(digestOf("2026-10-22"));
  expect(host.querySelector("[data-testid=digest-tick-all]")!.textContent).toBe("Deselect all");
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-tick-all]")!.click());
  expect(ticks()).toEqual([false, false, false]);
  expect(host.querySelector("[data-testid=digest-archive]")!.hasAttribute("disabled")).toBe(true);
  expect(host.querySelector("[data-testid=digest-tick-all]")!.textContent).toBe("Select all");
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-tick-all]")!.click());
  expect(ticks()).toEqual([true, true, true]);
});

it("plan 162: the header says what the batch was, the day it reaches back to", async () => {
  await show(digestOf("2026-10-22"));
  expect(host.querySelector("[data-testid=digest-coverage]")!.textContent).toMatch(/^Prepared today from 3 newsletters since \w{3}, \w{3} \d+(, \d{4})?$/);
});

it("pass 2: everything archived says it's all done", async () => {
  archived = { undoId: 6, archived: 3, archivedIds: [1, 2, 3], changed: 0, spared: 0 };
  await show(digestOf("2026-10-22"));
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-archive]")!.click());
  served = { ...digestOf("2026-10-22"), liveIds: [], readIds: [] };
  await act(async () => useToday.setState({ digest: served }));
  expect(host.querySelector("[data-testid=digest-all-done]")!.textContent).toBe("All done for today.");
  expect(host.querySelectorAll("[data-testid=digest-item]")).toHaveLength(0);
});

it("Codex review: one archived elsewhere meanwhile stays listed, said so; a second Archive's Undo leaves the first done", async () => {
  // 2 was archived in another window after the page drew: the backend skips it
  archived = { undoId: 7, archived: 1, archivedIds: [1], changed: 1, spared: 0 };
  await show({ ...digestOf("2026-10-22"), liveIds: [1, 2, 3] });
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[2]!.click());
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-archive]")!.click());
  served = { ...digestOf("2026-10-22"), liveIds: [3], readIds: [] };
  await act(async () => useToday.setState({ digest: served }));
  expect(states()).toEqual(["archived:Archived", "keep:Stays in Inbox"]);
  expect(host.querySelector("[data-testid=digest-done]")!.textContent).toBe("Archived 1 newsletter.");
  // then the kept one too, and that one's Undo: the first Archive stays done
  archived = { undoId: 8, archived: 1, archivedIds: [3], changed: 0, spared: 0 };
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[1]!.click());
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-archive]")!.click());
  served = { ...digestOf("2026-10-22"), liveIds: [], readIds: [] };
  await act(async () => useToday.setState({ digest: served }));
  expect(host.querySelector("[data-testid=digest-done]")!.textContent).toContain("Archived 2 newsletters.");
  await undoInline();
  served = { ...digestOf("2026-10-22"), liveIds: [3], readIds: [] };
  await act(async () => useToday.setState({ digest: served }));
  await vi.waitFor(() => expect(host.querySelector("[data-testid=digest-done]")!.textContent).toBe("Archived 1 newsletter."));
  expect(states()).toEqual(["archived:Archived", "archive:"]);
});

it("Codex review: an inline Undo that fails says so, with a retry", async () => {
  const { useSnack } = await import("~/lib/snack");
  archived = { undoId: 9, archived: 1, archivedIds: [1], changed: 0, spared: 0 };
  await show(digestOf("2026-10-22"));
  for (const i of [1, 2]) await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[i]!.click());
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-archive]")!.click());
  undoFails = true;
  await undoInline();
  await vi.waitFor(() => expect(JSON.stringify(useSnack.getState())).toContain("can no longer be undone"));
  undoFails = false;
  expect(host.querySelector("[data-testid=digest-done]")).not.toBeNull();
});

it("Codex review, round 2: an older day's Undo leaves today's page as it was left", async () => {
  const { useSnack, runUndo } = await import("~/lib/snack");
  archived = { undoId: 10, archived: 1, archivedIds: [1], changed: 0, spared: 0 };
  await show(digestOf("2026-10-22"));
  for (const i of [1, 2]) await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[i]!.click());
  await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-archive]")!.click());
  const old = useSnack.getState().undo!;
  // the next day's digest, and a choice made on it
  served = digestOf("2026-10-23");
  await act(async () => useToday.setState({ digest: served }));
  await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[0]!.click());
  expect(ticks()).toEqual([false, true, true]);
  await act(async () => runUndo(old));
  expect(useToday.getState().pick?.day).toBe("2026-10-23|digest");
  expect([...useToday.getState().pick!.toggled]).toEqual([1]);
  expect(ticks()).toEqual([false, true, true]);
});

it("plan 442: no \"Written with AI\" anywhere on the page, and the header is the title and the coverage alone; the ticks are the quiet ones", async () => {
  await show(digestOf("2026-10-22"));
  expect(host.querySelectorAll("[data-testid=digest-item]").length).toBeGreaterThan(0);
  expect(page().textContent).not.toContain("Written with AI");
  expect(page().textContent).not.toContain("It can make mistakes");
  const ticks = [...host.querySelectorAll("[data-testid=digest-tick]")];
  expect(ticks.length).toBeGreaterThan(0);
  expect(ticks.every((b) => b.hasAttribute("data-quiet"))).toBe(true);
  // automated mail has no coverage line: nothing empty is left under its title
  await show(digestOf("2026-10-22", true));
  expect([...host.querySelector("[data-testid=digest-header]")!.children].map((c) => c.getAttribute("data-testid"))).toEqual(["digest-title"]);
});

it("plan 162 (Codex review): a digest that failed for a reason Settings fixes offers AI settings beside Try again; one that timed out doesn't", async () => {
  await show({ ...digestOf("2026-10-22"), state: "failed", errorKind: "auth" } as DigestRow);
  expect(host.querySelector("[data-testid=digest-retry]")).not.toBeNull();
  expect(host.querySelector("[data-testid=digest-error-settings]")!.textContent).toBe("AI settings");
  await unmount();
  await show({ ...digestOf("2026-10-22"), state: "failed", errorKind: "rate_limited" } as DigestRow);
  expect(host.querySelector("[data-testid=digest-retry]")).not.toBeNull();
  expect(host.querySelector("[data-testid=digest-error-settings]")).toBeNull();
});

it("plan 162 (Codex review): a digest whose provider answered with an error says so, not that it couldn't be reached", async () => {
  await show({ ...digestOf("2026-10-22"), state: "failed", errorKind: "provider_error" } as DigestRow);
  expect(host.querySelector("[data-testid=digest-failed-text]")!.textContent).toMatch(/answered with an error/);
  expect(host.querySelector("[data-testid=digest-failed-text]")!.textContent).not.toMatch(/reach/i);
  await unmount();
  await show({ ...digestOf("2026-10-22"), state: "failed", errorKind: "provider_not_found" } as DigestRow);
  expect(host.querySelector("[data-testid=digest-failed-text]")!.textContent).toMatch(/doesn’t have that model/);
  await unmount();
  // a key without permission isn't a rejected key, and Settings fix it
  await show({ ...digestOf("2026-10-22"), state: "failed", errorKind: "provider_no_permission" } as DigestRow);
  expect(host.querySelector("[data-testid=digest-failed-text]")!.textContent).toMatch(/refused this request for your key: it doesn’t have permission/);
  expect(host.querySelector("[data-testid=digest-error-settings]")).not.toBeNull();
});

describe("plan 166: Not a newsletter", () => {
  const senders = () => [...host.querySelectorAll("[data-testid=digest-from]")].map((e) => e.textContent);
  const undoSnack = () => act(async () => undoNow(useSnack.getState().current!.action!.undo!));

  it("the row's control: its sender leaves the page and Archive at once, no model, no opening; Undo brings it back as it was", async () => {
    await show(digestOf("2026-10-22"));
    useToday.setState({ fromDigest: null });
    // unticked first: Undo must bring it back unticked, after an Untick all / Tick all in between (Codex critique)
    await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[1]!.click());
    calls.length = 0;
    const control = host.querySelectorAll<HTMLElement>("[data-testid=digest-not-newsletter]")[1]!;
    expect(control.getAttribute("aria-label")).toBe("Not a newsletter");
    // beside Open, never inside it
    expect(control.closest("[data-testid=digest-open]")).toBeNull();
    await act(async () => control.click());
    expect(senders()).toEqual(["Sender 1", "Sender 3"]);
    expect(host.querySelector("[data-testid=digest-archive]")!.textContent).toBe("Archive 2");
    expect(calls.map((c) => c.method).filter((m) => m !== "today.digest" && m !== "threads.list" && m !== "today.list")).toEqual(["today.notNewsletter"]);
    expect(calls[0]!.params).toEqual({ senders: [{ email: "news@sender2.test", name: "Sender 2" }] });
    expect(useToday.getState().fromDigest).toBeNull();
    // Today's header counts without it at once
    expect(useToday.getState().digest!.liveIds).toEqual([1, 3]);
    // whatever a read brings meanwhile (the backend's answer from before), it stays out
    await act(async () => useToday.setState({ digest: digestOf("2026-10-22") }));
    expect(senders()).toEqual(["Sender 1", "Sender 3"]);
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-tick-all]")!.click());
    expect(ticks()).toEqual([false, false]);
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-tick-all]")!.click());
    expect(useSnack.getState().current!.message).toBe("Sender 2 won't be in your digest");
    await undoSnack();
    expect(calls.find((c) => c.method === "today.notNewslettersUndo")!.params).toEqual({ remove: [{ email: "news@sender2.test", id: "e7" }], restore: [] });
    await act(async () => useToday.setState({ digest: digestOf("2026-10-22") }));
    expect(senders()).toEqual(["Sender 1", "Sender 2", "Sender 3"]);
    expect(ticks()).toEqual([true, false, true]);
  });

  it("the row's menu: Open, and Not a newsletter, which gives the keys back to the page and lands them on the next row", async () => {
    await show(digestOf("2026-10-22"));
    const row = host.querySelectorAll<HTMLElement>("[data-testid=digest-item]")[0]!;
    expect(row.hasAttribute("data-context-menu")).toBe(true);
    host.querySelectorAll<HTMLElement>("[data-testid=digest-open]")[0]!.focus();
    await act(async () => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 2 })));
    const item = await vi.waitFor(() => {
      const el = document.querySelector<HTMLElement>("[data-testid=digest-menu-not-newsletter]");
      expect(el).not.toBeNull();
      return el!;
    });
    expect(document.querySelector("[data-testid=digest-menu-open]")!.textContent).toBe("Open");
    expect(getApp().menuOpen).toBe(true);
    await act(async () => item.click());
    expect(senders()).toEqual(["Sender 2", "Sender 3"]);
    expect(getApp().menuOpen).toBe(false);
    await act(async () => new Promise<void>((r) => requestAnimationFrame(() => r())));
    expect(document.activeElement).toBe(host.querySelector("[data-digest-open='2']"));
  });

  it("Codex review: a sender the cap dropped isn't hidden here any more, Undo hides it again; a long name is kept to 200", async () => {
    await show(digestOf("2026-10-22"));
    useToday.setState({ notNewsletters: new Set(["news@sender3.test"]) });
    evicted = [{ id: "e3", email: "news@sender3.test", name: "Sender 3", at: 1 }];
    try {
      await act(async () => useToday.setState({ digest: { ...digestOf("2026-10-22"), items: [1, 2, 3].map((id) => ({ ...item(id), from: id === 1 ? "N".repeat(300) : `Sender ${id}` })) } }));
      calls.length = 0;
      await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-not-newsletter]")[0]!.click());
      expect((calls.find((c) => c.method === "today.notNewsletter")!.params as { senders: { name: string }[] }).senders[0]!.name).toHaveLength(200);
      expect([...useToday.getState().notNewsletters]).toEqual(["news@sender1.test"]);
      await undoSnack();
      expect(calls.find((c) => c.method === "today.notNewslettersUndo")!.params).toEqual({ remove: [{ email: "news@sender1.test", id: "e7" }], restore: evicted });
      expect([...useToday.getState().notNewsletters]).toEqual(["news@sender3.test"]);
    } finally {
      evicted = [];
    }
  });

  it("Archive names each row's sender, so one said not to be a newsletter meanwhile is left alone", async () => {
    await show(digestOf("2026-10-22"));
    calls.length = 0;
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-archive]")!.click());
    expect((calls.find((c) => c.method === "today.digestArchive")!.params as { items: { fromEmail?: string }[] }).items.map((i) => i.fromEmail)).toEqual(["news@sender1.test", "news@sender2.test", "news@sender3.test"]);
  });
});

describe("plan 312: what the reader took away on the way back leaves the page", () => {
  const day = "2026-10-25";
  const rows = () => [...host.querySelectorAll("[data-testid=digest-item]")].map((e) => e.textContent!.match(/Issue \d/)![0]);
  /** the reader took these away, back from `from` (`leaveToDigest`): out of the Inbox by the digest's account of it */
  const takenAway = (ids: number[], from: number) => useToday.setState({ takenAway: new Set(ids), pick: { day: `${day}|automated`, toggled: new Set(), scroll: 0, from, opened: new Set([from]) } });
  const without = (ids: number[]): DigestRow => ({ ...digestOf(day, true), liveIds: [1, 2, 3].filter((id) => !ids.includes(id)) });

  it("gone, not muted; the keys on the row that took its place (the one above at the end); back in the Inbox, back on the page", async () => {
    // the last test's page would take the way back first
    await unmount();
    takenAway([2], 2);
    await show(without([2]));
    expect(rows()).toEqual(["Issue 1", "Issue 3"]);
    expect(document.activeElement).toBe(host.querySelector("[data-digest-open='3']"));
    expect(host.querySelector("[data-testid=digest-count]")!.textContent).toBe("2 messages");
    await unmount();
    takenAway([3], 3);
    await show(without([3]));
    expect(document.activeElement).toBe(host.querySelector("[data-digest-open='2']"));
    // its Undo, from wherever it was pressed: in the Inbox again, so on the page again
    await act(async () => useToday.setState({ digest: digestOf(day, true) }));
    expect(rows()).toEqual(["Issue 1", "Issue 2", "Issue 3"]);
  });

  it("Codex review: still in the Inbox (the action failed, or was undone before the page came back), still listed", async () => {
    await unmount();
    takenAway([2], 2);
    await show(digestOf(day, true));
    expect(rows()).toEqual(["Issue 1", "Issue 2", "Issue 3"]);
    expect(document.activeElement).toBe(host.querySelector("[data-digest-open='2']"));
  });

  it("the last one taken away is clear skies, the keys on its title", async () => {
    await unmount();
    takenAway([1, 2, 3], 3);
    await show(without([1, 2, 3]));
    expect(host.querySelector("[data-testid=digest-page][data-empty]")).not.toBeNull();
    expect(document.activeElement).toBe(host.querySelector("[data-testid=digest-clear-title]"));
  });
});

describe("plan 286: nothing left to review is clear skies", () => {
  const clear = () => host.querySelector<HTMLElement>("[data-testid=digest-page][data-empty]");

  it("no row: the kite, its words and the page's ×; a later read with rows replaces it on the same mount", async () => {
    await show(null);
    expect(clear()).not.toBeNull();
    expect(clear()!.textContent).toContain("Clear skies.");
    expect(clear()!.textContent).toContain("Nothing left to review.");
    expect(host.querySelector("[data-testid=digest-clear-kite]")!.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelector("[data-testid=digest-close]")).not.toBeNull();
    served = digestOf("2026-10-25", true);
    await act(async () => listeners.get("todayDigest")!());
    expect(clear()).toBeNull();
    expect(host.querySelectorAll("[data-testid=digest-item]")).toHaveLength(3);
  });

  it("beside, on the column's surface with no ×, and the keys land on its title", async () => {
    await show(null, "column");
    expect(clear()!.dataset.place).toBe("column");
    expect(clear()!.classList.contains("bg-pane")).toBe(true);
    expect(host.querySelector("[data-testid=digest-close]")).toBeNull();
    expect(digestKeys.current!.focus()).toBe(true);
    expect(document.activeElement).toBe(host.querySelector("[data-testid=digest-clear-title]"));
  });

  it("every sender hidden brings it before the backend's next read, and while that read says none; Undo brings the rows back, ticked as each was when hidden", async () => {
    // Codex review: the snacks stand on the foot that's there: lifted with the rows, down with clear skies, up with the Undo
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === "digest-actions" ? 48 : 0;
    });
    const row: DigestRow = { ...digestOf("2026-10-25", true), liveIds: [1, 2, 3] };
    await show(row);
    expect(useSnack.getState().pageLift).toBe(48);
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-tick-all]")!.click());
    await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[1]!.click());
    expect(ticks()).toEqual([true, false, true]);
    calls.length = 0;
    // hidden from the row's menu's way: the foot's Hide takes the ticked, so the last one goes by its own
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-hide]")!.click());
    expect(clear()).toBeNull();
    const undoFirst = useSnack.getState().current!.action!.undo!;
    await act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[0]!.click());
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-hide]")!.click());
    expect(clear()).not.toBeNull();
    expect(useSnack.getState().pageLift).toBe(0);
    // the backend's read: nothing automated left
    served = null;
    await act(async () => listeners.get("todayDigest")!());
    expect(clear()).not.toBeNull();
    await act(async () => undoNow(useSnack.getState().current!.action!.undo!));
    await act(async () => undoNow(undoFirst));
    expect(calls.filter((c) => c.method === "today.notNewslettersUndo")).toHaveLength(2);
    // its read after the Undo: the rows again, on the same page
    served = row;
    await act(async () => listeners.get("todayDigest")!());
    expect(clear()).toBeNull();
    expect([...host.querySelectorAll("[data-testid=digest-item]")].map((e) => e.textContent!.match(/Issue \d/)![0])).toEqual(["Issue 1", "Issue 2", "Issue 3"]);
    // each ticked as it was when hidden (the second was ticked on its own before its Hide)
    expect(ticks()).toEqual([true, true, true]);
    expect(useSnack.getState().pageLift).toBe(48);
    height.mockRestore();
  });

  it("plan 457: Automated mail's last rows archived from the page are clear skies, its Undo under the words once the snack is gone, through a read that says none", async () => {
    archived = { undoId: 6, archived: 3, archivedIds: [1, 2, 3], changed: 0, spared: 0 };
    await show(digestOf("2026-10-25", true));
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-tick-all]")!.click());
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-archive]")!.click());
    expect(clear()).not.toBeNull();
    // the snack carries the Undo: not a second one here
    expect(clear()!.querySelector("[data-testid=digest-undo]")).toBeNull();
    // the backend's read: nothing automated left (Codex critique: the day, and so its Undo, are kept)
    served = null;
    await act(async () => listeners.get("todayDigest")!());
    await act(async () => dismissSnackNow());
    expect(clear()!.querySelector("[data-testid=digest-undo]")).not.toBeNull();
  });

  it("a digest's last rows archived keep its finished state and its words", async () => {
    archived = { undoId: 6, archived: 3, archivedIds: [1, 2, 3], changed: 0, spared: 0 };
    await show(digestOf("2026-10-25"));
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-archive]")!.click());
    served = { ...digestOf("2026-10-25"), liveIds: [], readIds: [] };
    await act(async () => useToday.setState({ digest: served }));
    expect(clear()).toBeNull();
    expect(host.querySelector("[data-testid=digest-all-done]")).not.toBeNull();
  });
});

describe("plan 457: Automated mail's keys follow the ticks, and the page says only what it can do", () => {
  const day = "2026-10-26";
  const automatedRow = (): DigestRow => digestOf(day, true);
  const tick = (n: number) => act(async () => host.querySelectorAll<HTMLElement>("[data-testid=digest-tick]")[n]!.click());
  const archivedItems = () => (calls.filter((c) => c.method === "today.digestArchive").at(-1)?.params as { items: { threadId: number }[] } | undefined)?.items.map((i) => i.threadId);
  const focusRow = (id: number) => act(async () => host.querySelector<HTMLElement>(`[data-digest-open='${id}']`)!.focus());
  beforeEach(() => {
    calls.length = 0;
  });

  it("at rest the foot has the count and Select all, no Archive; ticked, Archive (n) with its key", async () => {
    await show(automatedRow());
    expect(host.querySelector("[data-testid=digest-count]")!.textContent).toBe("3 messages");
    expect(host.querySelector("[data-testid=digest-tick-all]")!.textContent).toBe("Select all");
    expect(host.querySelector("[data-testid=digest-archive]")).toBeNull();
    await tick(1);
    expect(host.querySelector("[data-testid=digest-count]")!.textContent).toBe("1 of 3 selected");
    expect(host.querySelector("[data-testid=digest-archive]")!.textContent).toBe("Archive (1)");
    expect(host.querySelector("[data-testid=digest-archive]")!.getAttribute("aria-keyshortcuts")).toBe("E");
  });

  it("e archives the ticked rows; with none ticked, the row the keys are on; with neither, nothing (never the checks behind the page)", async () => {
    archived = { undoId: 7, archived: 2, archivedIds: [1, 3], changed: 0, spared: 0 };
    await show(automatedRow());
    await tick(0);
    await tick(2);
    let handled = false;
    await act(async () => void (handled = digestKeys.current!.archive()));
    expect(handled).toBe(true);
    expect(archivedItems()).toEqual([1, 3]);
    await unmount();
    archived = { undoId: 8, archived: 1, archivedIds: [2], changed: 0, spared: 0 };
    useToday.setState({ pick: null });
    await show(automatedRow());
    await focusRow(2);
    await act(async () => void (handled = digestKeys.current!.archive()));
    expect(handled).toBe(true);
    expect(archivedItems()).toEqual([2]);
    calls.length = 0;
    await act(async () => (document.activeElement as HTMLElement | null)?.blur());
    await act(async () => void (handled = digestKeys.current!.archive()));
    expect(handled).toBe(true);
    expect(archivedItems()).toBeUndefined();
  });

  it("a digest's rows come ticked: e takes only the row the keys are on, and Esc doesn't untick them", async () => {
    archived = { undoId: 9, archived: 1, archivedIds: [2], changed: 0, spared: 0 };
    await show(digestOf(day));
    await focusRow(2);
    await act(async () => void digestKeys.current!.archive());
    expect(archivedItems()).toEqual([2]);
    // Esc leaves them; * n (Codex review) unticks them
    expect(digestKeys.current!.clearTicks(true)).toBe(false);
    let cleared = false;
    await act(async () => void (cleared = digestKeys.current!.clearTicks(false)));
    expect(cleared).toBe(true);
    expect(ticks().every((on) => !on)).toBe(true);
  });

  it("⌘A ticks every row; Esc unticks them first, then it's the way out", async () => {
    await show(automatedRow());
    await act(async () => digestKeys.current!.selectAll());
    expect(ticks()).toEqual([true, true, true]);
    let cleared = false;
    await act(async () => void (cleared = digestKeys.current!.clearTicks(true)));
    expect(cleared).toBe(true);
    expect(ticks()).toEqual([false, false, false]);
    expect(digestKeys.current!.clearTicks(true)).toBe(false);
  });

  it("after an Archive the keys go to the row that took the first one's place, not the first row", async () => {
    archived = { undoId: 10, archived: 1, archivedIds: [2], changed: 0, spared: 0 };
    await show(automatedRow());
    await focusRow(2);
    await act(async () => void digestKeys.current!.archive());
    await act(async () => new Promise<void>((r) => requestAnimationFrame(() => r())));
    expect(document.activeElement).toBe(host.querySelector("[data-digest-open='3']"));
  });

  it("each row has its own Archive (named, on hover or Tab), the ticked rows' when it's one of several ticked", async () => {
    archived = { undoId: 11, archived: 1, archivedIds: [3], changed: 0, spared: 0 };
    await show(automatedRow());
    const buttons = () => [...host.querySelectorAll<HTMLElement>("[data-testid=digest-row-archive]")];
    expect(buttons()).toHaveLength(3);
    expect(buttons()[0]!.getAttribute("aria-label")).toBe("Archive");
    // Codex review: described by its subject, no key claimed (e may take other rows), no pointer while hidden
    expect(document.getElementById(buttons()[0]!.getAttribute("aria-describedby")!)!.textContent).toBe("Issue 1");
    expect(buttons()[0]!.hasAttribute("data-shortcut")).toBe(false);
    expect(buttons()[0]!.className).toContain("pointer-events-none");
    await act(async () => buttons()[2]!.click());
    expect(archivedItems()).toEqual([3]);
    await unmount();
    useToday.setState({ pick: null });
    await show(automatedRow());
    await tick(0);
    await tick(1);
    expect(buttons()[0]!.getAttribute("aria-label")).toBe("Archive 2");
  });

  it("the page tells the store what it shows and what's still in the Inbox, for the reader to move on through", async () => {
    await show({ ...automatedRow(), liveIds: [1, 3] });
    const view = useToday.getState().digestView!;
    expect(view.ids).toEqual([1, 2, 3]);
    expect([...view.inbox]).toEqual([1, 3]);
  });

  it("beside, a batch that takes the open newsletter moves the reader on to the next one; the chevron isn't there", async () => {
    archived = { undoId: 12, archived: 1, archivedIds: [2], changed: 0, spared: 0 };
    const { setApp } = await import("~/state/app");
    setApp({ selectedId: 2 });
    useToday.setState({ fromDigest: 2, pick: { day: `${day}|automated`, toggled: new Set([2]), scroll: 0, from: 2, opened: new Set([2]) } });
    await show(automatedRow(), "column");
    expect(host.querySelector("[data-digest-open] svg")).toBeNull();
    await act(async () => void digestKeys.current!.archive());
    expect(useToday.getState().fromDigest).toBe(3);
    expect(getApp().selectedId).toBe(3);
    useToday.setState({ fromDigest: null });
    setApp({ selectedId: null });
  });

  it("Codex review: a batch moves the reader on by what was really archived: a spared row is next", async () => {
    archived = { undoId: 13, archived: 1, archivedIds: [1], changed: 0, spared: 1 };
    const { setApp } = await import("~/state/app");
    setApp({ selectedId: 1 });
    useToday.setState({ fromDigest: 1, pick: { day: `${day}|automated`, toggled: new Set([1, 2]), scroll: 0, from: 1, opened: new Set([1]) } });
    await show(automatedRow(), "column");
    await act(async () => void digestKeys.current!.archive());
    expect(useToday.getState().fromDigest).toBe(2);
    useToday.setState({ fromDigest: null });
    setApp({ selectedId: null });
  });

  it("Codex review: beside, the open newsletter whose sender was hidden keeps its place in the view, to move on from", async () => {
    const { setApp } = await import("~/state/app");
    setApp({ selectedId: 2 });
    useToday.setState({ fromDigest: 2, pick: { day: `${day}|automated`, toggled: new Set(), scroll: 0, from: 2, opened: new Set([2]) } });
    await show(automatedRow(), "column");
    await act(async () => useToday.setState({ notNewsletters: new Set(["news@sender2.test"]), digest: { ...automatedRow(), items: [1, 3].map(item), liveIds: [1, 3] } }));
    expect(useToday.getState().digestView!.ids).toEqual([1, 2, 3]);
    expect(useToday.getState().digestView!.inbox.has(2)).toBe(false);
    useToday.setState({ fromDigest: null });
    setApp({ selectedId: null });
  });

  it("Codex review: after an Archive, ticking again says what's picked, not what was archived", async () => {
    archived = { undoId: 14, archived: 1, archivedIds: [1], changed: 0, spared: 0 };
    await show(automatedRow());
    await tick(0);
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-archive]")!.click());
    expect(host.querySelector("[data-testid=digest-done]")).not.toBeNull();
    await tick(0);
    expect(host.querySelector("[data-testid=digest-done]")).toBeNull();
    expect(host.querySelector("[data-testid=digest-count]")!.textContent).toBe("1 of 2 selected");
  });

  it("Codex review: clear skies keeps the page's keys (its heading has them), so nothing reaches the feed", async () => {
    await show(null);
    await act(async () => host.querySelector<HTMLElement>("[data-testid=digest-clear-title]")!.focus());
    expect(digestKeys.current!.has()).toBe(true);
  });

  it("Codex review: opening a newsletter from the list beside lets go of the feed's checks (they'd be what e acts on)", async () => {
    const { setApp } = await import("~/state/app");
    setApp({ selectedId: 1, checked: new Set([77]) });
    useToday.setState({ fromDigest: 1, pick: { day: `${day}|automated`, toggled: new Set(), scroll: 0, from: 1, opened: new Set([1]) } });
    await show(automatedRow(), "column");
    await act(async () => host.querySelector<HTMLElement>("[data-digest-open='3']")!.click());
    expect(getApp().selectedId).toBe(3);
    expect(getApp().checked.size).toBe(0);
    useToday.setState({ fromDigest: null });
    setApp({ selectedId: null });
  });
});


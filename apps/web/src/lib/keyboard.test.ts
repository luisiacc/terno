/**
 * Plan 24: j at the end of the loaded rows on List's conversation page asks
 * for the next page, then moves. A page that answers after the user moved
 * again, or went back to the list, moves nothing for them (Codex review).
 * Node; the RPC client and the components keyboard.ts reaches are stubbed.
 */
import type { ThreadSummary } from "@terno/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const html = { classList: { contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, removeAttribute() {}, style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => "" } };
  const g = globalThis as Record<string, unknown>;
  g.document = { documentElement: html, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, head: { appendChild() {} }, createElement: () => ({}), activeElement: null, body: {}, addEventListener() {} };
  g.window = globalThis;
  // a window's own listeners (other windows' storage events: lib/first-run, lib/pro-offer)
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.localStorage = { setItem() {}, getItem: () => null, removeItem() {} };
  g.requestAnimationFrame = () => 0;
  return { page: null as null | ((v: unknown) => void), fail: null as null | ((e: unknown) => void), calls: [] as string[] };
});

vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string) => {
      fake.calls.push(method);
      // the next page waits until the test answers it
      if (method === "threads.list") return new Promise((resolve, reject) => ((fake.page = resolve), (fake.fail = reject)));
      return Promise.resolve({});
    },
    on: () => () => {},
  },
}));
vi.mock("~/components/thread-list", () => ({ listScroller: {}, focusSearch() {} }));
const keyed = vi.hoisted(() => vi.fn());
vi.mock("~/lib/input-way", async (actual) => ({ ...(await actual<typeof import("~/lib/input-way")>()), markKeyed: keyed }));
vi.mock("~/components/snack-dock", () => ({ focusDock: () => false, inDock: () => false, dockCameFrom: () => null }));
vi.mock("~/components/thread-menu", () => ({ openMenuForSelection() {} }));
vi.mock("~/components/category-snackbar", () => ({ snackbarControls: { current: null } }));
// plan 465: the card's own rules are christmas-offer.test's; here only that the menu reaches it
const showChristmas = vi.hoisted(() => vi.fn());
vi.mock("~/lib/christmas-offer", () => ({ showChristmasOfferForDev: showChristmas }));

const { installKeyboard, move, sendShownDraft } = await import("./keyboard");
const { isMac } = await import("~/lib/select");
const { registerDraftCommands } = await import("~/lib/draft-commands");
const { useSnack, resetSnacks } = await import("~/lib/snack");
const { useAppearance } = await import("~/lib/appearance");
const { closePage } = await import("./page");
const { getApp, setApp } = await import("~/state/app");
const { listKey, loadMore, useList } = await import("~/state/list");

const row = (id: number): ThreadSummary => ({ id, unread: false, starred: false, categoryIds: [], lastDate: 1000 - id }) as unknown as ThreadSummary;
const nextPage = { items: [row(4), row(5)], nextCursor: null };

beforeEach(() => {
  fake.page = null;
  fake.fail = null;
  useAppearance.setState({ layout: "list" });
  setApp({ view: "inbox", query: "", categoryId: null, accountId: null, reviewCategoryId: null, checked: new Set(), compose: null, selectedId: 3, readerOpen: true });
  const items = [row(1), row(2), row(3)];
  useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])), key: listKey(), itemsKey: listKey(), nextCursor: { lastDate: 0, id: 3 }, loading: false, loadingMore: false });
});

describe("j past the loaded rows on the page (plan 24)", () => {
  it("loads the next page, then moves to its first thread", async () => {
    move(1);
    await vi.waitFor(() => expect(fake.page).not.toBeNull());
    fake.page!(nextPage);
    await vi.waitFor(() => expect(getApp().selectedId).toBe(4));
  });

  it("Older twice while the page is on its way: one step, not none (third Codex review)", async () => {
    move(1);
    await vi.waitFor(() => expect(fake.page).not.toBeNull());
    move(1);
    fake.page!(nextPage);
    await vi.waitFor(() => expect(getApp().selectedId).toBe(4));
  });

  it("Older while the list's own scrolling already asked for the next page: it steps once that page is in (fourth Codex review)", async () => {
    void loadMore();
    await vi.waitFor(() => expect(fake.page).not.toBeNull());
    move(1);
    fake.page!(nextPage);
    await vi.waitFor(() => expect(getApp().selectedId).toBe(4));
  });

  it("a next page that fails says so, and the cursor stays (fourth Codex review)", async () => {
    resetSnacks();
    move(1);
    await vi.waitFor(() => expect(fake.fail).not.toBeNull());
    fake.fail!(new Error("backend went away"));
    await vi.waitFor(() => expect(useSnack.getState().current?.message).toBe("Couldn't load older conversations. Try again in a moment."));
    expect(getApp().selectedId).toBe(3);
  });

  it("a page that answers after k moved the cursor doesn't move it again", async () => {
    move(1);
    await vi.waitFor(() => expect(fake.page).not.toBeNull());
    move(-1);
    expect(getApp().selectedId).toBe(2);
    fake.page!(nextPage);
    await vi.waitFor(() => expect(useList.getState().items).toHaveLength(5));
    expect(getApp().selectedId).toBe(2);
  });

  it("a page that answers after Esc moves nothing on the list", async () => {
    move(1);
    await vi.waitFor(() => expect(fake.page).not.toBeNull());
    closePage();
    fake.page!(nextPage);
    await vi.waitFor(() => expect(useList.getState().items).toHaveLength(5));
    expect(getApp().selectedId).toBe(3);
  });
});

describe("⌘Enter that no form took (plan 158)", () => {
  const sends: string[] = [];
  const commands = (key: string) => registerDraftCommands(key, { send: () => sends.push(key) } as unknown as Parameters<typeof registerDraftCommands>[1]);
  beforeEach(() => { sends.length = 0; (document as { activeElement: unknown }).activeElement = null; });

  it("with focus nowhere, the new message on screen is the one it sends (which says what stops it)", () => {
    const off = commands("new:1");
    setApp({ compose: { key: "new:1", seq: 1 } as never, dialog: null, menuOpen: false });
    sendShownDraft();
    expect(sends).toEqual(["new:1"]);
    off();
  });

  it("never from behind a dialog or a menu, nor with no new message", () => {
    const off = commands("new:1");
    setApp({ compose: { key: "new:1", seq: 1 } as never, dialog: "settings", menuOpen: false });
    sendShownDraft();
    setApp({ dialog: null, menuOpen: true });
    sendShownDraft();
    setApp({ compose: null, menuOpen: false });
    sendShownDraft();
    expect(sends).toEqual([]);
    off();
  });
  it("with no draft to send, the key is left alone: an action preview's ⌘Enter is Apply", () => {
    const doc = document as unknown as { addEventListener: unknown; removeEventListener: unknown };
    let onKey!: (e: unknown) => void;
    doc.addEventListener = (type: string, f: (e: unknown) => void) => { if (type === "keydown") onKey = f; };
    doc.removeEventListener = () => {};
    const uninstall = installKeyboard();
    const press = () => {
      const e = { key: "Enter", metaKey: isMac, ctrlKey: !isMac, altKey: false, shiftKey: false, repeat: false, isComposing: false, getModifierState: () => false, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; } };
      onKey(e);
      return e.defaultPrevented;
    };
    setApp({ compose: null, dialog: null, menuOpen: false });
    expect(press()).toBe(false);
    const off = commands("new:1");
    setApp({ compose: { key: "new:1", seq: 1 } as never });
    expect(press()).toBe(true);
    expect(sends).toEqual(["new:1"]);
    off();
    uninstall();
  });
});

describe("Esc with a popover open (plan 210, iteration 4, merge)", () => {
  it("is the popover's, even with the keyboard still on what opened it: the conversation beside What matters' feed stays; with none open, Esc puts it away", () => {
    const doc = document as unknown as { addEventListener: unknown; removeEventListener: unknown; querySelector: (s: string) => unknown };
    let onKey!: (e: unknown) => void;
    doc.addEventListener = (type: string, f: (e: unknown) => void) => { if (type === "keydown") onKey = f; };
    doc.removeEventListener = () => {};
    const uninstall = installKeyboard();
    const press = () => {
      const e = { key: "Escape", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, getModifierState: () => false, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; } };
      onKey(e);
    };
    useAppearance.setState({ layout: "split" });
    setApp({ today: true, selectedId: 3, compose: null, dialog: null, menuOpen: false, checked: new Set(), scope: null, query: "" });
    const query = doc.querySelector;
    // the reader's Change… popover, open (Base UI's own listener closes it)
    doc.querySelector = (selector: string) => (selector.includes("popover-content") ? {} : null);
    press();
    expect(getApp().selectedId).toBe(3);
    doc.querySelector = query;
    press();
    expect(getApp().selectedId).toBeNull();
    uninstall();
  });
});

describe("o on a message's header with the digest's list beside (plan 251, Codex review)", () => {
  it("toggles the message, as Enter does; elsewhere o is the digest's", async () => {
    const { digestKeys } = await import("~/state/today");
    const doc = document as unknown as { addEventListener: unknown; removeEventListener: unknown; activeElement: unknown };
    let onKey!: (e: unknown) => void;
    doc.addEventListener = (type: string, f: (e: unknown) => void) => { if (type === "keydown") onKey = f; };
    doc.removeEventListener = () => {};
    const uninstall = installKeyboard();
    const press = () => onKey({ key: "o", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, getModifierState: () => false, defaultPrevented: false, preventDefault() {} });
    const opened: string[] = [];
    digestKeys.current = { beside: true, has: () => true, step() {}, toggle() {}, open: () => opened.push("digest"), focus: () => true, leave() {}, archive: () => false, selectAll() {}, clearTicks: () => false };
    setApp({ compose: null, dialog: null, menuOpen: false });
    (globalThis as Record<string, unknown>).HTMLElement ??= class {};
    // a message's header button (node: a stand-in with what the resolver and the handler read)
    const header = Object.assign(Object.create((globalThis as unknown as { HTMLElement: { prototype: object } }).HTMLElement.prototype), { dataset: { testid: "message-toggle" }, click: () => opened.push("header"), closest: () => null, matches: () => false, isContentEditable: false, tagName: "BUTTON", getAttribute: () => null, hasAttribute: () => false });
    doc.activeElement = header;
    press();
    doc.activeElement = null;
    press();
    expect(opened).toEqual(["header", "digest"]);
    digestKeys.current = null;
    uninstall();
  });
});

describe("j in What matters while its own answer is on its way (Codex code review)", () => {
  it("opens nothing from the last visit's rows, which aren't on screen", async () => {
    const { useFeedRow, useToday } = await import("~/state/today");
    setApp({ today: true, view: "all", accountId: null, categoryId: null, selectedId: null, compose: null, dialog: null, menuOpen: false, checked: new Set(), scope: null, query: "" });
    expect(getApp().today).toBe(true);
    useToday.setState({ rows: [{ id: "a", threadId: 41 }, { id: "b", threadId: 42 }] as never });
    useList.setState({ key: listKey(), itemsKey: "", items: [], index: new Map(), loading: true });
    const moves = useFeedRow.getState().moves;
    move(1, true);
    expect(useFeedRow.getState().moves).toBe(moves);
    expect(getApp().selectedId).toBeNull();
    setApp({ today: false, view: "inbox" });
  });
});

describe("⌘F and ⌘G (plan 317)", () => {
  // (node: what openFind reads of the page)
  (globalThis as Record<string, unknown>).HTMLIFrameElement ??= class {};
  (document as unknown as { getSelection: () => null }).getSelection = () => null;
  it("open the bar in the conversation shown, step the reader's matches, and leave a key nothing takes to the browser", async () => {
    const { findHost, matchSteps, useReaderFind } = await import("~/lib/reader-find");
    const doc = document as unknown as { addEventListener: unknown; removeEventListener: unknown };
    let onKey!: (e: unknown) => void;
    doc.addEventListener = (type: string, f: (e: unknown) => void) => { if (type === "keydown") onKey = f; };
    doc.removeEventListener = () => {};
    const uninstall = installKeyboard();
    const press = (key: string, shift = false) => {
      const e = { key, metaKey: isMac, ctrlKey: !isMac, altKey: false, shiftKey: shift, repeat: false, isComposing: false, getModifierState: () => false, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; } };
      onKey(e);
      return e.defaultPrevented;
    };
    setApp({ compose: null, dialog: null, menuOpen: false, selectedId: 3 });
    useReaderFind.setState({ threadId: null, open: false, phrase: "", focus: 0 });
    // no conversation to find in: the browser's own find
    findHost.current = null;
    expect(press("f")).toBe(false);
    expect(useReaderFind.getState().open).toBe(false);
    findHost.current = { threadId: 3 };
    expect(press("f")).toBe(true);
    expect(useReaderFind.getState()).toMatchObject({ threadId: 3, open: true });
    // under a dialog, nothing
    useReaderFind.setState({ open: false });
    setApp({ dialog: "shortcuts" });
    expect(press("f")).toBe(false);
    setApp({ dialog: null });
    // ⌘G steps what the line shows; with nothing there, nothing
    const steps: number[] = [];
    expect(press("g")).toBe(false);
    matchSteps.current = (by) => (steps.push(by), true);
    expect(press("g")).toBe(true);
    expect(press("G", true)).toBe(true);
    expect(steps).toEqual([1, -1]);
    matchSteps.current = null;
    findHost.current = null;
    uninstall();
  });

  it("on the desktop the menu holds them: the key is left to its accelerator, and its command does what the key would", async () => {
    const { findHost, useReaderFind } = await import("~/lib/reader-find");
    const doc = document as unknown as { addEventListener: unknown; removeEventListener: unknown };
    let onKey!: (e: unknown) => void;
    doc.addEventListener = (type: string, f: (e: unknown) => void) => { if (type === "keydown") onKey = f; };
    doc.removeEventListener = () => {};
    let command!: (c: string) => void;
    const w = window as unknown as { ternoDesktop?: unknown };
    w.ternoDesktop = { menuOwnsFind: true, onCommand: (f: (c: string) => void) => ((command = f), () => {}) };
    const uninstall = installKeyboard();
    setApp({ compose: null, dialog: null, menuOpen: false, selectedId: 3 });
    useReaderFind.setState({ threadId: null, open: false, phrase: "", focus: 0 });
    findHost.current = { threadId: 3 };
    const e = { key: "f", metaKey: isMac, ctrlKey: !isMac, altKey: false, shiftKey: false, repeat: false, isComposing: false, getModifierState: () => false, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; } };
    onKey(e);
    expect(e.defaultPrevented).toBe(false);
    expect(useReaderFind.getState().open).toBe(false);
    command("reader.find");
    expect(useReaderFind.getState().open).toBe(true);
    // under a dialog the menu's Find does nothing either
    useReaderFind.setState({ open: false });
    setApp({ dialog: "shortcuts" });
    command("reader.find");
    expect(useReaderFind.getState().open).toBe(false);
    setApp({ dialog: null });
    findHost.current = null;
    delete w.ternoDesktop;
    uninstall();
  });
});

describe("⌘G with the find bar open (plan 317, Codex code review)", () => {
  it("is the bar's with nothing found, and nothing under the full message view (no host)", async () => {
    const { findHost, matchSteps, useReaderFind, stepMatches } = await import("~/lib/reader-find");
    setApp({ selectedId: 3 });
    matchSteps.current = () => false;
    findHost.current = { threadId: 3 };
    useReaderFind.setState({ threadId: 3, open: true, phrase: "zz", focus: 0 });
    expect(stepMatches(1)).toBe(true);
    useReaderFind.setState({ open: false });
    expect(stepMatches(1)).toBe(false);
    // covered: the reader's own steps don't run
    let stepped = 0;
    matchSteps.current = () => (stepped++, true);
    findHost.current = null;
    expect(stepMatches(1)).toBe(false);
    expect(stepped).toBe(0);
    matchSteps.current = null;
  });
});

describe("Help's commands (plan 333)", () => {
  it("takes ⌘K itself and drops the menu's echo of it, in either order; Keyboard Shortcuts and Show Tips Again act", async () => {
    const { useTips } = await import("~/lib/tips");
    let now = 1000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const doc = document as unknown as { addEventListener: unknown; removeEventListener: unknown };
    let onKey!: (e: unknown) => void;
    doc.addEventListener = (type: string, f: (e: unknown) => void) => { if (type === "keydown") onKey = f; };
    doc.removeEventListener = () => {};
    let command!: (c: string) => void;
    const w = window as unknown as { ternoDesktop?: unknown };
    w.ternoDesktop = { menuOwnsFind: true, onCommand: (f: (c: string) => void) => ((command = f), () => {}) };
    const uninstall = installKeyboard();
    setApp({ compose: null, dialog: null, menuOpen: false });
    const press = () => {
      const e = { key: "k", metaKey: isMac, ctrlKey: !isMac, altKey: false, shiftKey: false, repeat: false, isComposing: false, getModifierState: () => false, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; } };
      onKey(e);
      return e.defaultPrevented;
    };
    // the key, then the menu's echo of the same press: one toggle
    expect(press()).toBe(true);
    expect(getApp().dialog).toBe("palette");
    command("palette.open");
    expect(getApp().dialog).toBe("palette");
    // the echo first, then the key: still one
    now += 1000;
    command("palette.open");
    expect(getApp().dialog).toBeNull();
    expect(press()).toBe(true);
    expect(getApp().dialog).toBeNull();
    // a click on the item, later, is its own
    now += 1000;
    command("palette.open");
    expect(getApp().dialog).toBe("palette");
    setApp({ dialog: null });
    clock.mockRestore();
    command("help.shortcuts");
    expect(getApp().dialog).toBe("shortcuts");
    // over Settings (which may hold an edit) it does nothing, as `?` there does (Codex code review #1)
    setApp({ dialog: "settings" });
    command("help.shortcuts");
    expect(getApp().dialog).toBe("settings");
    setApp({ dialog: null });
    useTips.setState({ pending: { id: "category-drag", target: 1 } });
    command("tips.reset");
    expect(useTips.getState().pending).toBeNull();
    delete w.ternoDesktop;
    uninstall();
  });
});

describe("a desktop menu's command (plan 460, the Codex code review)", () => {
  it("counts as a key: ⌘P's command after a click opens the sheet at once, though its key comes later or never", () => {
    let menu!: (command: string) => void;
    (window as unknown as { ternoDesktop?: unknown }).ternoDesktop = { onCommand: (f: (c: string) => void) => ((menu = f), () => {}) };
    const uninstall = installKeyboard();
    keyed.mockClear();
    menu("list.toggleUnread");
    expect(keyed).toHaveBeenCalledOnce();
    uninstall();
    delete (window as unknown as { ternoDesktop?: unknown }).ternoDesktop;
  });
});

describe("the menu's Back and Forward while typing (plan 473)", () => {
  it("are the field's (the composer's outdent, indent): the accelerator's echo is dropped there, taken elsewhere", () => {
    let menu!: (command: string) => void;
    (window as unknown as { ternoDesktop?: unknown }).ternoDesktop = { onCommand: (f: (c: string) => void) => ((menu = f), () => {}) };
    const uninstall = installKeyboard();
    const doc = document as unknown as { activeElement: unknown };
    doc.activeElement = { tagName: "DIV", isContentEditable: true };
    keyed.mockClear();
    menu("nav.back");
    menu("nav.forward");
    expect(keyed).not.toHaveBeenCalled();
    doc.activeElement = null;
    menu("nav.back");
    expect(keyed).toHaveBeenCalledOnce();
    uninstall();
    delete (window as unknown as { ternoDesktop?: unknown }).ternoDesktop;
  });
});

describe("Dev Stuff → Show Pro Offer (plan 348, a local build's menu)", () => {
  it("opens the sidebar box's Pro offer, in place of the dialog that was open", () => {
    let menu!: (command: string) => void;
    (window as unknown as { ternoDesktop?: unknown }).ternoDesktop = { onCommand: (f: (c: string) => void) => ((menu = f), () => {}) };
    const uninstall = installKeyboard();
    setApp({ dialog: "settings" });
    menu("dev.showProOffer");
    expect(getApp().dialog).toBe("proOffer");
    setApp({ dialog: null });
    uninstall();
    delete (window as unknown as { ternoDesktop?: unknown }).ternoDesktop;
  });
});

describe("Dev Stuff → Show Christmas Offer (plan 465, a local build's menu)", () => {
  it("shows the sidebar's Christmas card", () => {
    let menu!: (command: string) => void;
    (window as unknown as { ternoDesktop?: unknown }).ternoDesktop = { onCommand: (f: (c: string) => void) => ((menu = f), () => {}) };
    const uninstall = installKeyboard();
    menu("dev.showChristmasOffer");
    expect(showChristmas).toHaveBeenCalledOnce();
    uninstall();
    delete (window as unknown as { ternoDesktop?: unknown }).ternoDesktop;
  });
});

describe("Help → Show Setup Again (plan 297, a local build's menu)", () => {
  it("shows the setup as a preview, over any dialog; while it shows, mail's keys do nothing behind it", async () => {
    const { useSetup } = await import("./first-run");
    const doc = document as unknown as { addEventListener: unknown; removeEventListener: unknown };
    let onKey!: (e: unknown) => void;
    doc.addEventListener = (type: string, f: (e: unknown) => void) => { if (type === "keydown") onKey = f; };
    doc.removeEventListener = () => {};
    let menu!: (command: string) => void;
    (window as unknown as { ternoDesktop?: unknown }).ternoDesktop = { onCommand: (f: (c: string) => void) => ((menu = f), () => {}) };
    const uninstall = installKeyboard();
    const press = (key: string, mod = false) => {
      const e = { key, metaKey: mod && isMac, ctrlKey: mod && !isMac, altKey: false, shiftKey: false, repeat: false, isComposing: false, getModifierState: () => false, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; } };
      onKey(e);
      return e.defaultPrevented;
    };
    useSetup.setState({ open: false, preview: false, place: "done" });
    setApp({ dialog: "settings", settings: { ...getApp().settings, characterKeys: true } as never });
    menu("setup.show");
    expect(useSetup.getState()).toMatchObject({ preview: true, place: "welcome" });
    expect(getApp().dialog).toBeNull();
    // the Codex code review #1: Delete (Trash) behind the preview would have trashed the open conversation
    setApp({ selectedId: 4 });
    expect(press("Delete")).toBe(false);
    expect(press("e")).toBe(false);
    // plan 501 (Codex's code review): the keys and menu commands that pass over dialogs would reach that mail too
    const { useReaderFind, findHost } = await import("~/lib/reader-find");
    useReaderFind.setState({ threadId: null, open: false, phrase: "", focus: 0 });
    findHost.current = { threadId: 4 };
    fake.calls = [];
    for (const key of ["j", "p", "f"]) press(key, true);
    for (const command of ["reader.find", "reader.print", "thread.trash", "thread.archive", "compose.new"]) menu(command);
    expect(useReaderFind.getState().open).toBe(false);
    expect(getApp()).toMatchObject({ selectedId: 4, compose: null, dialog: null });
    expect(fake.calls).toEqual([]);
    // Settings is asked for by name
    menu("settings.open");
    expect(getApp().dialog).toBe("settings");
    setApp({ dialog: null });
    findHost.current = null;
    useSetup.setState({ preview: false, open: false });
    uninstall();
    delete (window as unknown as { ternoDesktop?: unknown }).ternoDesktop;
  });
});

describe("selection-scoped rapid-step debounce (plan 360, Codex #4)", () => {
  it("debounces only rapid keyboard repeat steps and clears immediately on an explicit click", async () => {
    const { isRapidSelection } = await import("~/state/threads");
    const { pressRow } = await import("~/lib/select");
    const { useList } = await import("~/state/list");
    const { useAppearance } = await import("~/lib/appearance");
    useAppearance.setState({ layout: "split" });
    const items = [10, 11, 12, 13].map((id) => ({ id, subject: `t${id}`, fromName: "Ana" })) as never[];
    useList.setState({ items, index: new Map([[10, 0], [11, 1], [12, 2], [13, 3]]), nextCursor: null });
    setApp({ selectedId: 10, today: false, people: false, checked: new Set(), scope: null });

    // Simulate a pause > 120ms before the first j press
    const origNow = performance.now;
    let clock = 1000;
    performance.now = () => clock;
    try {
      // First single j: not rapid -> not debounced
      move(1, true);
      expect(getApp().selectedId).toBe(11);
      expect(isRapidSelection(11)).toBe(false);

      // Second j 30ms later: rapid -> debounced for 12
      clock += 30;
      move(1, true);
      expect(getApp().selectedId).toBe(12);
      expect(isRapidSelection(12)).toBe(true);

      // Immediate explicit click on another row clears rapid flag even 10ms later
      clock += 10;
      pressRow(13, { meta: false, ctrl: false, shift: false });
      expect(getApp().selectedId).toBe(13);
      expect(isRapidSelection(13)).toBe(false);
      expect(isRapidSelection(12)).toBe(false);

      // Stepping at boundary does not mark rapid
      clock += 20;
      move(1, true);
      expect(getApp().selectedId).toBe(13);
      expect(isRapidSelection(13)).toBe(false);
    } finally {
      performance.now = origNow;
    }
  });
});

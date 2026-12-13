import { beforeEach, describe, expect, it, vi } from "vitest";

/** plan 437 §6–7: opening a conversation and leaving screens by Back, with the router and React's effects stood in */
const h = vi.hoisted(() => ({
  felt: [] as string[],
  heard: [] as string[],
  key: "reader-1",
  refs: new Map<number, { current: unknown }>(),
  ref: 0,
  cleanups: [] as (() => void)[],
  // the reader's focus effects, run as the router would: on each focus, with their cleanups on blur
  focusEffects: [] as (() => void | (() => void))[],
  backKey: [] as (() => boolean)[],
}));
vi.mock("./haptics", () => ({
  haptic: { open: () => void h.felt.push("open"), back: () => void h.felt.push("back") },
  readyHaptic: (name: string) => void h.felt.push(`ready:${name}`),
}));
vi.mock("../host/ui-sounds", () => ({
  uiSounds: { open: () => void h.heard.push("open"), back: () => void h.heard.push("back"), warm: () => void h.heard.push("warm") },
}));
vi.mock("expo-router", () => ({ useRoute: () => ({ key: h.key }), useFocusEffect: (f: () => void) => void h.focusEffects.push(f) }));
vi.mock("react-native", () => ({
  BackHandler: {
    addEventListener: (_: string, l: () => boolean) => {
      h.backKey.push(l);
      return { remove: () => void h.backKey.splice(h.backKey.indexOf(l), 1) };
    },
  },
}));
// a render is a call: effects run at once (their cleanups kept), refs are kept per call order, callbacks are themselves
vi.mock("react", async (actual) => ({
  ...(await actual<typeof import("react")>()),
  useEffect: (f: () => void | (() => void)) => {
    const cleanup = f();
    if (cleanup) h.cleanups.push(cleanup);
  },
  useCallback: <T,>(f: T) => f,
  useRef: <T,>(v: T) => {
    const i = h.ref++;
    if (!h.refs.has(i)) h.refs.set(i, { current: v });
    return h.refs.get(i)!;
  },
}));

const { screenLeft, ScreenFeedback, useConversationFeedback, backByHand, OPEN_LATE } = await import("./nav-feedback");

const POP = { type: "POP", source: "reader-1" };
const DISMISS = { type: "POP" };
const GO_BACK = { type: "GO_BACK" };

/** a stand-in route's navigation: what it's listening for, and whether it's in front */
function navigation(focused: boolean) {
  const listeners = new Map<string, (e?: unknown) => void>();
  return {
    listeners,
    focused,
    isFocused(): boolean {
      return this.focused;
    },
    addListener: (type: string, l: (e?: unknown) => void) => (listeners.set(type, l), () => listeners.delete(type)),
  };
}

/** a render of the reader's hook (its focus effects collected, not run) */
function render(shown: boolean) {
  h.ref = 0;
  h.focusEffects.length = 0;
  useConversationFeedback(shown);
}
const focus = () => h.focusEffects.forEach((f) => f());
/** the reader shown for real and in front */
function opened() {
  render(true);
  focus();
}

beforeEach(() => {
  vi.useRealTimers();
  h.felt.length = 0;
  h.heard.length = 0;
  h.refs.clear();
  h.cleanups.length = 0;
  h.focusEffects.length = 0;
  h.backKey.length = 0;
  h.key = "reader-1";
  // what an earlier test left showing is forgotten (a screen gone, not in front)
  screenLeft("reader-1", undefined, false);
});

describe("plan 437 §7: leaving a screen", () => {
  it("the screen in front, left by the native back button or swipe (a POP from it), is felt; a conversation also heard", () => {
    screenLeft("settings-page", { type: "POP", source: "settings-page" }, true);
    expect([h.felt, h.heard]).toEqual([["back"], []]);
    opened();
    screenLeft("reader-1", POP, true);
    expect([h.felt, h.heard]).toEqual([["back", "open", "back"], ["open", "back"]]);
  });

  it("the app leaving on its own is neither: router.back() after an act or a choice, router.dismiss(), a jump to the root, a replace (Astra's code review, 2)", () => {
    opened();
    for (const action of [GO_BACK, DISMISS, { type: "POP_TO_TOP" }, { type: "REPLACE" }, undefined]) screenLeft("reader-1", action, true);
    expect([h.felt, h.heard]).toEqual([["open"], ["open"]]);
  });

  it("a GO_BACK the person asked for (an in-app Back, Android's Back key) is theirs, once, and only just after", () => {
    vi.useFakeTimers();
    backByHand("page");
    screenLeft("page", GO_BACK, true);
    screenLeft("page", GO_BACK, true);
    expect(h.felt).toEqual(["back"]);
    backByHand("page");
    vi.advanceTimersByTime(700);
    screenLeft("page", GO_BACK, true);
    expect(h.felt).toEqual(["back"]);
  });

  it("only for the screen it was asked for: another screen's GO_BACK just after is the app's own, and a POP only from the screen it took (Codex's review of §11, 8 and 9)", () => {
    vi.useFakeTimers();
    backByHand("reader-1");
    screenLeft("page", GO_BACK, true);
    expect(h.felt).toEqual([]);
    screenLeft("reader-1", GO_BACK, true);
    expect(h.felt).toEqual(["back"]);
    screenLeft("page", { type: "POP", source: "another" }, true);
    expect(h.felt).toEqual(["back"]);
  });

  it("several gone at once, only the one in front counts", () => {
    opened();
    screenLeft("reader-1", POP, false);
    expect([h.felt, h.heard]).toEqual([["open"], ["open"]]);
  });

  it("each screen listens through its own navigation, tracks being in front, hears Android's Back key while in front, and keeps listening to the end of the task", async () => {
    const nav = navigation(true);
    ScreenFeedback({ navigation: nav, route: { key: "page" }, children: null });
    expect([...nav.listeners.keys()].sort()).toEqual(["blur", "focus", "removed", "transitionStart"]);
    expect(h.backKey).toHaveLength(1);
    nav.listeners.get("blur")!();
    expect(h.backKey).toHaveLength(0);
    nav.listeners.get("removed")!({ data: { action: { type: "POP", source: "page" } } });
    expect(h.felt).toEqual([]);
    nav.listeners.get("focus")!();
    // the key pressed: never handled here (the router goes back), but that GO_BACK is the person's
    expect(h.backKey[0]!()).toBe(false);
    h.cleanups.forEach((c) => c());
    // unmounted: `removed` still comes this task
    nav.listeners.get("removed")!({ data: { action: GO_BACK } });
    expect(h.felt).toEqual(["back"]);
    await Promise.resolve();
    expect([nav.listeners.size, h.backKey.length]).toEqual([0, 0]);
  });

  it("plan 437 §11: the stack starting to take away the screen in front (the native back button, a swipe begun) readies the back, never feels it; a push over it or a screen coming in doesn't; the chosen sounds are warmed as a screen mounts", () => {
    const nav = navigation(true);
    ScreenFeedback({ navigation: nav, route: { key: "page" }, children: null });
    expect(h.heard).toEqual(["warm"]);
    const start = nav.listeners.get("transitionStart")!;
    start({ data: { closing: false } });
    start({ data: { closing: true } });
    // a swipe let go: nothing more
    expect(h.felt).toEqual(["ready:back"]);
    // pushed over: the router moved the focus first
    nav.focused = false;
    start({ data: { closing: true } });
    expect(h.felt).toEqual(["ready:back"]);
  });
});

describe("plan 437 §6: opening a conversation", () => {
  it("felt and heard on its first focus for real, not on mount (a preloaded reader), and not again on coming back to it (Astra's code review, 7)", () => {
    render(true);
    expect(h.felt).toEqual([]);
    focus();
    render(true);
    focus();
    expect([h.felt, h.heard]).toEqual([["open"], ["open"]]);
  });

  it("never while it isn't shown for real (a preview, loading, missing, outside the space); once it is, on that focus", () => {
    render(false);
    focus();
    expect(h.felt).toEqual([]);
    render(true);
    focus();
    expect(h.felt).toEqual(["open"]);
  });

  it("with the push or not at all: one that loaded later than OPEN_LATE after it came in opens quietly, and still sounds as it's left (Codex's review of §11, 10)", () => {
    vi.useFakeTimers();
    render(false);
    focus();
    vi.advanceTimersByTime(OPEN_LATE + 1);
    render(true);
    focus();
    expect([h.felt, h.heard]).toEqual([[], []]);
    screenLeft("reader-1", POP, true);
    expect([h.felt, h.heard]).toEqual([["back"], ["back"]]);
    // loaded within it: felt and heard
    h.key = "reader-2";
    h.refs.clear();
    render(false);
    focus();
    vi.advanceTimersByTime(OPEN_LATE - 50);
    render(true);
    focus();
    expect(h.felt).toEqual(["back", "open"]);
     screenLeft("reader-2", undefined, false);
  });

  it("a conversation never shown for real leaves without its sound", () => {
    render(false);
    focus();
    screenLeft("reader-1", POP, true);
    expect([h.felt, h.heard]).toEqual([["back"], []]);
  });

  it("unmounted, it's still a conversation for the `removed` that comes this task; unmounted without one (the mailbox switched), forgotten", async () => {
    opened();
    h.cleanups.splice(0).forEach((c) => c());
    screenLeft("reader-1", POP, true);
    expect(h.heard).toEqual(["open", "back"]);
    h.refs.clear();
    opened();
    h.cleanups.splice(0).forEach((c) => c());
    await Promise.resolve();
    screenLeft("reader-1", POP, true);
    expect(h.heard).toEqual(["open", "back", "open"]);
  });
});

import { onboardingSample } from "@terno/client/onboarding-sample";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// the row's surroundings as plain stand-ins: the test reads the elements a render returns, nothing is mounted
vi.mock("react-native", () => ({ StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 }, Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push() {} }) }));
vi.mock("../client-context", () => ({ useClient: () => ({}) }));
let boot: { settings: { phonePreviewLines: 0 | 1 | 2 } } | null = null;
vi.mock("../lib/boot", () => ({ useBoot: () => boot }));
vi.mock("../theme", () => ({ usePalette: () => ({ swipe: {} }), markOf: () => "", metrics: { gutter: 16, face: 40 } }));
vi.mock("./avatar", () => ({ Avatar: "Avatar", colorOf: () => 1 }));
vi.mock("./context-row", () => ({ ContextRow: "ContextRow" }));
vi.mock("./menu-store", () => ({ useOwnedMenu: () => () => {} }));
vi.mock("./row-surface", () => ({ RowStill: "RowStill" }));
vi.mock("./swipe-row", () => ({ SwipeRow: "SwipeRow" }));
vi.mock("./thread-menu", () => ({ ACT: new Proxy({}, { get: () => ({ icon: "archive", label: "common.undo" }) }), actOn() {}, threadMenu: () => [] }));
vi.mock("./row-text", async (actual) => {
  const m = await actual<typeof import("./row-text")>();
  return { ...m, threadRowText: vi.fn(m.threadRowText) };
});

const { ThreadRow, ThreadRowView } = await import("./thread-row");
const { threadRowText } = await import("./row-text");

/** the elements under `node`, depth first */
function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

describe("a conversation row (plan 386)", () => {
  it("works out its words once a render, for its name and its look alike (Astra's code review, 5)", () => {
    const thread = onboardingSample().inbox[0]!;
    vi.mocked(threadRowText).mockClear();
    const render = (ThreadRow as unknown as { type: (p: object) => ReactNode }).type;
    const tree = render({ thread, tab: "mail", first: true });
    const view = [...elements(tree)].find((e) => e.type === ThreadRowView)!;
    // the look drawn as the list would: its own render must not ask again
    elements(ThreadRowView(view.props as Parameters<typeof ThreadRowView>[0])).next();
    expect(threadRowText).toHaveBeenCalledTimes(1);
    const row = [...elements(tree)].find((e) => e.type === "ContextRow")!;
    expect(row.props.label).toBe(threadRowText(thread).label);
  });
});

describe("a conversation row's swipe (plan 399)", () => {
  it("slides off only where its list takes it out, never on a page with no list (Astra's code review, 2)", () => {
    const thread = onboardingSample().inbox[0]!;
    const render = (ThreadRow as unknown as { type: (p: object) => ReactNode }).type;
    const place = { view: "inbox", query: "", folder: null, categoryId: null, reviewCategoryId: null };
    const swipe = (list: object | null) => [...elements(render({ thread, tab: "mail", first: true, acts: { place, list } }))].find((e) => e.type === "SwipeRow")!.props as { leading: { leaves: boolean }; trailing: { leaves: boolean } };
    const listed = swipe({});
    expect([listed.leading.leaves, listed.trailing.leaves]).toContain(true);
    const unlisted = swipe(null);
    expect([unlisted.leading.leaves, unlisted.trailing.leaves]).toEqual([false, false]);
  });
});

describe("a conversation row's preview lines (plan 423)", () => {
  const render = (ThreadRow as unknown as { type: (p: object) => ReactNode }).type;
  /** the row as the list draws it with the phone's setting at `lines` (null: no bootstrap yet) */
  const drawn = (lines: 0 | 1 | 2 | null) => {
    boot = lines === null ? null : { settings: { phonePreviewLines: lines } };
    const thread = { ...onboardingSample().inbox[0]!, snippet: "Can we move it to Thursday?" };
    const tree = render({ thread, tab: "mail", first: true });
    boot = null;
    const view = [...elements(tree)].find((e) => e.type === ThreadRowView)!;
    const texts = [...elements(ThreadRowView(view.props as Parameters<typeof ThreadRowView>[0]))].filter((e) => e.type === "Text");
    const snippet = texts.find((e) => e.props.children === thread.snippet);
    const label = [...elements(tree)].find((e) => e.type === "ContextRow")!.props.label as string;
    return { snippet, label, thread };
  };

  it("draws the snippet in as many lines as the setting says, and none at all at None", () => {
    expect(drawn(1).snippet?.props.numberOfLines).toBe(1);
    expect(drawn(2).snippet?.props.numberOfLines).toBe(2);
    expect(drawn(0).snippet).toBeUndefined();
  });

  it("starts at two lines before the bootstrap is read, as the rows always had", () => {
    expect(drawn(null).snippet?.props.numberOfLines).toBe(2);
  });

  it("says the preview to VoiceOver only when it shows (Codex's critique, 4)", () => {
    const none = drawn(0);
    expect(none.label).not.toContain(none.thread.snippet);
    expect(none.label).toContain(none.thread.subject);
    expect(drawn(1).label).toContain(none.thread.snippet);
  });
});

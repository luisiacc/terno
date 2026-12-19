// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Ask's streaming answer, rendered: what Reduce Motion leaves when it's turned off part-way (plan 438) */
const h = vi.hoisted(() => ({ reduced: false }));
type P = { children?: ReactNode; style?: unknown; onPress?: () => void };
const openURL = vi.hoisted(() => vi.fn(async () => {}));
const ink = (style: unknown): string | undefined => {
  const all = [style].flat(9) as ({ color?: string } | null | false | undefined)[];
  return all.reduce<string | undefined>((c, s) => (s && s.color ? s.color : c), undefined);
};
vi.mock("react-native", async () => {
  const { createElement: el } = await import("react");
  return {
    ActivityIndicator: () => el("i", null),
    Linking: { openURL },
    Platform: { OS: "ios", select: (o: { ios?: unknown; default?: unknown }) => o.ios ?? o.default },
    Pressable: (p: P) => el("button", null, p.children as ReactNode),
    StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
    Text: (p: P) => el("span", { "data-ink": ink(p.style), onClick: p.onPress }, p.children as ReactNode),
    View: (p: P) => el("div", null, p.children as ReactNode),
  };
});
vi.mock("../theme", () => ({ usePalette: () => ({ ink: "#111111", ink2: "#222222", snippet: "#333333", accent: "#0000ff" }), metrics: { gutter: 20 } }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => h.reduced }));
vi.mock("./type", () => ({ type: {} }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));
vi.mock("../lib/copy", () => ({ useCopied: () => ({ said: null, copy: () => {} }) }));

const { Answer, Working } = await import("./ask-answer");

let root: Root;
let host: HTMLDivElement;
const running = (text: string) => ({ requestId: "r1", question: "When?", text, chunks: [], searchingOlder: false, older: null, reading: null, step: null, done: [] });
const draw = (text: string) => act(() => root.render(createElement(Working, { running: running(text) })));
/** words drawn faint: an ink with an alpha */
const faint = () => [...host.querySelectorAll("span")].filter((s) => /^#[0-9a-f]{8}$/i.test(s.dataset.ink ?? ""));

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  h.reduced = false;
});

describe("the streaming answer and Reduce Motion (plan 438)", () => {
  it("never takes back words shown while Reduce Motion was on, when it's turned off part-way (Astra's code review, 1)", () => {
    h.reduced = true;
    draw("Your flight ");
    draw("Your flight leaves on Monday at 9:40 from Terminal 2. ");
    expect(host.textContent).toContain("Terminal 2.");
    h.reduced = false;
    draw("Your flight leaves on Monday at 9:40 from Terminal 2. ");
    expect(host.textContent).toContain("Your flight leaves on Monday at 9:40 from Terminal 2.");
    expect(faint()).toEqual([]);
  });

  it("brings words that come after in faint, and settles them in the ink with no timer left", () => {
    draw("Your flight ");
    draw("Your flight leaves on Monday. ");
    expect(faint().length).toBeGreaterThan(0);
    act(() => void vi.advanceTimersByTime(500));
    expect(faint()).toEqual([]);
    expect(host.textContent).toContain("Your flight leaves on Monday.");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a finished answer's web links (plan 499)", () => {
  it("one found in the mail opens the browser; one no source holds is words", () => {
    const turn = { id: 1, conversationId: 1, kind: "question", question: "Where?", answer: "Pay at https://lumio.example/pay or https://evil.example/pay", status: "answered", sources: [], queries: [], model: null, provider: null, createdAt: 1, checks: { unlinked: false, unsupported: [], links: ["https://lumio.example/pay"] } } as unknown as Parameters<typeof Answer>[0]["turn"];
    act(() => root.render(createElement(Answer, { turn, onCite: () => {} })));
    const links = [...host.querySelectorAll("span")].filter((s) => s.dataset.ink === "#0000ff");
    expect(links.map((l) => l.textContent)).toEqual(["https://lumio.example/pay"]);
    act(() => links[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(openURL).toHaveBeenCalledWith("https://lumio.example/pay");
  });
});

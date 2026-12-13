// @vitest-environment jsdom
import { WHOLE } from "@terno/client/icon-fit";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listSight, SightContext } from "../ui/list-sight";

/**
 * Plan 445: the phone's binding of the shared icon store: one store per client, enabled only with the setting and a build
 * that can fetch, an avatar counted on screen while it's mounted on a shown screen and in the list shown (Codex's code
 * review, 8: a pill not chosen freezes its list, so its rows hear the list's sight), spam asking nothing.
 */
const h = vi.hoisted(() => ({
  shown: true,
  senderIcons: true,
  siteIcons: true,
  rpc: { call: async () => ({}), on: () => () => {} },
}));

vi.mock("../client-context", () => ({ useClient: () => h.rpc }));
vi.mock("./boot", () => ({ useBoot: () => ({ settings: { senderIcons: h.senderIcons }, host: { capabilities: { siteIcons: h.siteIcons } } }) }));
vi.mock("./use-shown", () => ({ useShown: () => h.shown }));
vi.mock("../../modules/terno-image", () => ({ ternoImage: null }));

const { phoneIconsFor, phoneMeasure, SenderIconsProvider, useSenderIcon } = await import("./sender-icons");

let root: Root;
let host: HTMLDivElement;
let visible: Map<string, boolean>;
let asked: string[];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  Object.assign(h, { shown: true, senderIcons: true, siteIcons: true, rpc: { call: async () => ({}), on: () => () => {} } });
  // the store this client gets, watched: what's on screen, and what's asked for
  const { store } = phoneIconsFor(h.rpc);
  visible = new Map();
  asked = [];
  vi.spyOn(store, "setVisible").mockImplementation((key, on) => void visible.set(key, on));
  vi.spyOn(store, "request").mockImplementation((key) => void asked.push(key));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

function Face({ email, allowed = true }: { email: string; allowed?: boolean }) {
  useSenderIcon(email, allowed);
  return null;
}
const draw = (children: ReactNode) => act(() => root.render(createElement(SenderIconsProvider, null, children)));

describe("the phone's website icons (plan 445)", () => {
  it("counts a mounted avatar on a shown screen, by its address in lower case, and lets it go when it unmounts", () => {
    draw(createElement(Face, { email: " News@GitHub.com " }));
    expect(asked).toEqual(["news@github.com"]);
    expect(visible.get("news@github.com")).toBe(true);
    draw(null);
    expect(visible.get("news@github.com")).toBe(false);
  });

  it("asks nothing for spam, off the screen, with the setting off, or in a build that can't fetch", () => {
    draw(createElement(Face, { email: "promo@spam.test", allowed: false }));
    h.shown = false;
    draw([createElement(Face, { key: "a", email: "promo@spam.test", allowed: false }), createElement(Face, { key: "b", email: "news@hidden.test" })]);
    expect(asked).toEqual([]);
    h.shown = true;
    for (const off of [{ senderIcons: false }, { siteIcons: false }]) {
      draw(null);
      Object.assign(h, { senderIcons: true, siteIcons: true }, off);
      draw(createElement(Face, { email: "news@off.test" }));
      expect(asked).toEqual([]);
    }
  });

  it("follows its list's sight while the list is frozen: a pill not chosen stops counting, chosen again counts (Codex's review, 8)", () => {
    const sight = listSight();
    draw(createElement(SightContext.Provider, { value: sight }, createElement(Face, { email: "news@linear.app" })));
    expect(visible.get("news@linear.app")).toBe(true);
    // no render: the list is frozen, only its sight is told
    act(() => sight.set(false));
    expect(visible.get("news@linear.app")).toBe(false);
    act(() => sight.set(true));
    expect(visible.get("news@linear.app")).toBe(true);
    expect(asked).toEqual(["news@linear.app", "news@linear.app"]);
    // hidden when it unmounts: it isn't counted down twice
    act(() => sight.set(false));
    draw(null);
    expect(visible.get("news@linear.app")).toBe(false);
  });

  it("keeps one store per client: another mailbox's client is another store", () => {
    const other = { call: async () => ({}), on: () => () => {} };
    expect(phoneIconsFor(h.rpc)).toBe(phoneIconsFor(h.rpc));
    expect(phoneIconsFor(other)).not.toBe(phoneIconsFor(h.rpc));
  });

  it("measures by the native pixels; an SVG, a build without the module, or a failure is a mark", async () => {
    const png = "data:image/png;base64,AAAA";
    expect(await phoneMeasure(null)(png)).toBe(WHOLE);
    const native = { pixels: vi.fn(async () => null) };
    expect(await phoneMeasure(native)("data:image/svg+xml;base64,PHN2Zy8+")).toBe(WHOLE);
    expect(native.pixels).not.toHaveBeenCalled();
    expect(await phoneMeasure(native)(png)).toBe(WHOLE);
    expect(await phoneMeasure({ pixels: async () => Promise.reject(new Error("no")) })(png)).toBe(WHOLE);
  });
});

// @vitest-environment jsdom
import { act, createElement, createRef, type ReactNode, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 400 (Astra's review 15): what Send found wrong in a recipient field is said under that field, and the composer can
 * put the caret there. React Native's views are DOM elements here; a text field is an input.
 */
vi.mock("react-native", () => {
  type P = { ref?: Ref<unknown>; children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string; accessibilityLiveRegion?: string };
  const aria = (p: P) => ({ ref: p.ref as Ref<HTMLElement>, "aria-label": p.accessibilityLabel, role: p.accessibilityRole === "alert" ? "alert" : undefined, "aria-live": p.accessibilityLiveRegion });
  return {
    AccessibilityInfo: { announceForAccessibility: () => {} },
    StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
    View: (p: P) => createElement("div", aria(p), p.children),
    Text: (p: P) => createElement("span", aria(p), p.children),
    Pressable: (p: P & { onPress?: () => void }) => createElement("button", { ...aria(p), onClick: p.onPress }, p.children),
    TextInput: (p: P & { value?: string }) => createElement("input", { ...aria(p), value: p.value, readOnly: true }),
  };
});
vi.mock("../client-context", () => ({ useClient: () => ({ call: () => new Promise(() => {}) }) }));
vi.mock("../theme", () => ({ usePalette: () => ({ hair: "#ccc", ink: "#000", ink2: "#666", danger: "#c00", fill: "#eee", accent: "#06f", onAccent: "#fff" }), metrics: { gutter: 16 } }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));
vi.mock("./type", () => ({ type: { body: {}, subhead: {} } }));

const { RecipientField } = await import("./recipient-field");
type Handle = import("./recipient-field").RecipientFieldHandle;

let root: Root;
let host: HTMLElement;
const render = (problem: string | null, ref?: Ref<Handle>) =>
  act(async () => root.render(createElement(RecipientField, { label: "Cc", value: "ana@example.com, not an address", others: [], accountId: 1, editable: true, problem, onChange: () => {}, ...(ref ? { ref } : {}) })));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
});

describe("a recipient field's problem (plan 400, Astra's review 15)", () => {
  it("is said under the field it's about, as an alert Android's live region reads", async () => {
    await render(null);
    expect(host.querySelector("[role=alert]")).toBeNull();
    await render("“not an address” isn’t an email address.");
    const line = host.querySelector("[role=alert]")!;
    expect(line.textContent).toBe("“not an address” isn’t an email address.");
    expect(line.getAttribute("aria-live")).toBe("assertive");
    // after the field's own line, where it's fixed
    const input = host.querySelector("input[aria-label=Cc]")!;
    expect(input.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("takes the caret when the composer puts it there", async () => {
    const ref = createRef<Handle>();
    await render("Add a recipient to send", ref);
    ref.current!.focus();
    expect(document.activeElement).toBe(host.querySelector("input[aria-label=Cc]"));
  });
});

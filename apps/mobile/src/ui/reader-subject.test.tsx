// @vitest-environment jsdom
import { t } from "@terno/i18n";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 436 §2: the reader's subject, its long references folded. Folded it reads whole to VoiceOver, isn't selectable (a
 * selection would copy the ellipsis) and unfolds on a tap; whole it's selectable. A blank subject says so and folds
 * nothing; a preview's (inert) neither unfolds nor selects.
 */
type P = { children?: ReactNode; onPress?: () => void; selectable?: boolean; accessibilityLabel?: string; accessibilityRole?: string; accessibilityActions?: unknown[] };
type T = P & { importantForAccessibility?: string; accessibilityElementsHidden?: boolean; style?: unknown };
// `outer`: the heading VoiceOver meets; `words`: the text shown, pressed and selected
const h = vi.hoisted(() => ({ outer: null as (P & { accessible?: boolean }) | null, words: null as T | null, reference: null as unknown }));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: { create: <S,>(s: S) => s },
  View: (p: P & { accessible?: boolean }) => {
    if (p.accessibilityRole === "header") h.outer = p;
    return createElement("div", null, p.children);
  },
  Text: (p: T) => {
    if (p.importantForAccessibility) h.words = p;
    else h.reference = p.style;
    return createElement("span", null, p.children);
  },
}));
vi.mock("../theme", () => ({ usePalette: () => ({}) }));

const { Subject } = await import("./reader-subject");

const ORDER = "Your order (#PO-211-16227922289270331) is waiting for your review!";
let root: Root;
let host: HTMLElement;
const render = (subject: string, inert = false, serif = false) => act(async () => root.render(createElement(Subject, { subject, inert, lead: true, serif })));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  root = createRoot(host);
  h.outer = null;
});
afterEach(() => act(() => root.unmount()));

describe("plan 436: the reader's subject", () => {
  it("folded: short on the page, whole to VoiceOver, not selectable; a tap shows it whole and selectable", async () => {
    await render(ORDER);
    expect(host.textContent).toBe("Your order (#PO-211…0331) is waiting for your review!");
    expect(h.outer!.accessibilityLabel).toBe(ORDER);
    expect(h.words!.selectable).toBe(false);
    expect(h.outer!.accessibilityActions).toEqual([{ name: "activate", label: t("mobile.reader.unfoldSubject") }]);
    await act(async () => h.words!.onPress!());
    expect(host.textContent).toBe(ORDER);
    expect(h.words!.selectable).toBe(true);
    expect(h.words!.onPress).toBeUndefined();
    expect(h.outer!.accessibilityActions).toBeUndefined();
  });

  it("one heading to VoiceOver, read whole either way; the words inside aren't met again (Astra's code review, 6)", async () => {
    await render(ORDER);
    expect(h.outer!.accessible).toBe(true);
    expect(h.words!.accessibilityElementsHidden).toBe(true);
    expect(h.words!.importantForAccessibility).toBe("no-hide-descendants");
    await act(async () => h.words!.onPress!());
    expect(h.outer!.accessibilityLabel).toBe(ORDER);
  });

  it("another subject, after one was shown whole, starts folded again (Astra's code review, 10)", async () => {
    await render(ORDER);
    await act(async () => h.words!.onPress!());
    const next = "Your order (#PO-998-55500011122233344) has shipped";
    await render(next);
    expect(host.textContent).toBe("Your order (#PO-998…3344) has shipped");
    expect(h.words!.selectable).toBe(false);
  });

  it("nothing to fold: the subject as it is, selectable, no tap", async () => {
    await render("Lunch on Friday?");
    expect(host.textContent).toBe("Lunch on Friday?");
    expect(h.words!.selectable).toBe(true);
    expect(h.words!.onPress).toBeUndefined();
  });

  it("a blank subject reads No subject and folds nothing", async () => {
    await render("   ");
    expect(host.textContent).toBe(t("common.noSubject"));
    expect(h.outer!.accessibilityLabel).toBe(t("common.noSubject"));
    expect(h.words!.onPress).toBeUndefined();
  });

  it("in a preview it stays folded: no tap, no selection", async () => {
    await render(ORDER, true);
    expect(host.textContent).toContain("…0331");
    expect(h.words!.onPress).toBeUndefined();
    expect(h.words!.selectable).toBe(false);
  });

  it("plan 440: a newsletter's title is the serif (plan 441: Newsreader, its weight in the file), and folds and reads as the row's does", async () => {
    await render(ORDER, false, true);
    expect(h.words!.style).toEqual([{ fontFamily: "NewsreaderTitle", fontSize: 25, lineHeight: 31, letterSpacing: -0.25 }, expect.anything()]);
    // its references ask no weight of the one face (Codex's plan critique, 3), their figures still tabular
    expect(JSON.stringify(h.reference)).not.toContain("fontWeight");
    expect(JSON.stringify(h.reference)).toContain("tabular-nums");
    expect(host.textContent).toContain("…0331");
    expect(h.outer!.accessibilityLabel).toBe(ORDER);
    await act(async () => h.words!.onPress!());
    expect(h.words!.selectable).toBe(true);
  });

  it("plan 441: a title with letters Newsreader lacks keeps the system serif, whole", async () => {
    await render("Εβδομαδιαίο δελτίο", false, true);
    expect(h.words!.style).toEqual([expect.objectContaining({ fontFamily: "ui-serif", fontSize: 24, fontWeight: "500" }), expect.anything()]);
    await render("Δελτίο (#PO-211-16227922289270331)", false, true);
    expect(JSON.stringify(h.reference)).toContain('"fontWeight":"400"');
  });
});

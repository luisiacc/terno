// @vitest-environment jsdom
import type { AiSummary } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 478 §10: the phone's summary card draws its rows. React Native's views are DOM elements here: a view keeps its
 * test id and what VoiceOver reads (`accessibilityLabel`), a text its style's weight.
 */
vi.mock("react-native", () => {
  type P = { children?: ReactNode; testID?: string; accessible?: boolean; accessibilityLabel?: string; style?: unknown; "aria-hidden"?: boolean };
  const flat = (s: unknown): Record<string, unknown> => (Array.isArray(s) ? Object.assign({}, ...s.map(flat)) : ((s as Record<string, unknown>) ?? {}));
  return {
    StyleSheet: { create: <T,>(s: T) => s },
    // VoiceOver reads a label only on a view that groups what's in it (`accessible`): a label without it is never heard
    View: (p: P) => createElement("div", { "data-testid": p.testID, "aria-label": p.accessible ? p.accessibilityLabel : undefined }, p.children),
    Text: (p: P) => createElement("span", { "data-weight": flat(p.style).fontWeight, "aria-hidden": p["aria-hidden"] }, p.children),
  };
});
vi.mock("../theme", () => ({ usePalette: () => ({ ink: "#111", ink2: "#555", ink3: "#999" }) }));
vi.mock("./fade-words", () => ({ FadeWords: (p: { text: string }) => createElement("span", { "data-fade": true }, p.text) }));

const { SummaryBody } = await import("./summary-body");

setLocale("en", en);

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const card = (over: Partial<AiSummary>): AiSummary => ({ threadId: 1, summary: "Hana moved the review from Jan 8 to Jan 11.", items: [], provider: "openai", model: "gpt-6-luna", generatedAt: 1, ...over });
const draw = (summary: AiSummary, messages?: { id: number }[]) => act(() => root.render(createElement(SummaryBody, { summary, messages })));
const rows = () => [...host.querySelectorAll<HTMLElement>("[data-testid=summary-row]")];
const marks = (el: Element) => [...el.querySelectorAll("[aria-hidden=true]")].filter((m) => m.textContent === "•").length;

describe("plan 478: the phone's summary rows", () => {
  it("under the sentence: no kind shown, said to VoiceOver with the day; asks in medium; Waiting on the one lead-in", () => {
    const due = new Date(Date.now() + 40 * 86_400_000);
    const day = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
    draw(card({ items: [{ kind: "action", text: "Bring the Q4 revenue deck", messageId: 1, due: day }, { kind: "waiting", text: "Hana: the agenda", messageId: 1 }, { kind: "date", text: "Board review at 10", messageId: 1, due: day }] }));
    expect(host.querySelector("[data-fade]")!.textContent).toBe("Hana moved the review from Jan 8 to Jan 11.");
    const [ask, waiting, date] = rows();
    expect(ask!.getAttribute("aria-label")).toMatch(/^To do: Bring the Q4 revenue deck, by \w+ \d+(?:, \d{4})?$/);
    expect(ask!.textContent).not.toContain("To do");
    expect(ask!.querySelector("[data-weight='500']")!.textContent).toBe("Bring the Q4 revenue deck");
    expect(waiting!.textContent).toBe("•Waiting on Hana: the agenda");
    expect(date!.querySelector("[data-weight='500']")).toBeNull();
    expect(date!.textContent).toMatch(/^•Board review at 10 · \w+ \d+(?:, \d{4})?$/);
  });

  it("a marker at two rows or more, none for one; a digest's lines each hang one", () => {
    draw(card({ items: [{ kind: "question", text: "Can you come?", messageId: 1 }] }));
    expect(marks(rows()[0]!)).toBe(0);
    draw(card({ summary: "The ferry adds a crossing.\nThe library reopens.\nThe market moves.", items: [{ kind: "question", text: "Can you come?", messageId: 1 }, { kind: "action", text: "Bring the tart", messageId: 1 }] }));
    const lines = [...host.querySelectorAll("[data-testid=summary-line]")];
    expect(lines.map((l) => l.textContent)).toEqual(["•The ferry adds a crossing.", "•The library reopens.", "•The market moves."]);
    expect(rows().map(marks)).toEqual([1, 1]);
  });

  it("with a since, its rows come first, as on the desktop; a stored decision row still draws", () => {
    draw(card({ since: { from: 2, text: "" }, items: [{ kind: "decision", text: "Atlas is the room", messageId: 1 }, { kind: "action", text: "Send the deck", messageId: 3 }] }), [{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(rows().map((r) => r.getAttribute("aria-label"))).toEqual(["To do: Send the deck", "Decision: Atlas is the room"]);
  });
});

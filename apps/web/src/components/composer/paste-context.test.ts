/**
 * Plan 426: a paste's data-pm-slice context builds its wrappers from the
 * clipboard's JSON, with attrs no parse rule read. Whatever they say, the
 * sent mail is what the editor shows: no markup the user never saw.
 */
import { emptyDoc, toEmailHtml, toPlainText } from "@terno/richtext";
import { JSDOM } from "jsdom";
import { EditorView } from "prosemirror-view";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newState } from "./editor";

const dom = new JSDOM("<!doctype html><html><body><div id=m></div></body></html>", { pretendToBeVisual: true });
const keys = ["window", "document", "navigator", "Node", "Element", "HTMLElement", "Text", "DOMParser", "MutationObserver", "getComputedStyle", "DocumentFragment"] as const;
const saved = new Map<string, unknown>();
const g = globalThis as Record<string, unknown>;

beforeAll(() => {
  for (const k of keys) {
    saved.set(k, g[k]);
    Object.defineProperty(g, k, { value: (dom.window as unknown as Record<string, unknown>)[k], configurable: true, writable: true });
  }
  dom.window.document.getSelection = () => null;
  dom.window.Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  dom.window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
});
afterAll(() => {
  for (const k of keys) Object.defineProperty(g, k, { value: saved.get(k), configurable: true, writable: true });
});

const HOSTILE = '2"><img src="https://attacker.invalid/p.gif"><b hidden data-x="';

function pasted(html: string): { html: string; text: string } {
  const mount = dom.window.document.getElementById("m")!;
  mount.innerHTML = "";
  const view = new EditorView(mount, { state: newState(emptyDoc()) });
  view.pasteHTML(html, { clipboardData: null, preventDefault() {} } as unknown as ClipboardEvent);
  const out = { html: toEmailHtml(view.state.doc), text: toPlainText(view.state.doc) };
  view.destroy();
  return out;
}

describe("a pasted slice context (plan 426)", () => {
  it.each([
    ["an ordered list's start", ["ordered_list", { start: HOSTILE }, "list_item", null]],
    ["a paragraph's align", ["paragraph", { align: HOSTILE, indent: 0 }]],
    ["a paragraph's indent", ["paragraph", { align: "left", indent: `1;background:url(https://attacker.invalid/p.gif)"><img src="https://attacker.invalid/p.gif` }]],
  ])("can't put %s into the sent mail", (_label, context) => {
    const sent = pasted(`<p data-pm-slice='1 1 ${JSON.stringify(context)}'>Tracking number 12345</p>`);
    expect(sent.html).not.toContain("attacker.invalid");
    expect(sent.html).not.toContain("<img");
    expect(sent.html).not.toContain("hidden");
    expect(sent.html).toContain("Tracking number 12345");
  });

  it("can't make the text part repeat an indent without end", () => {
    const sent = pasted(`<p data-pm-slice='1 1 ${JSON.stringify(["paragraph", { align: "left", indent: 1e9 }])}'>x</p>`);
    expect(sent.text.length).toBeLessThan(100);
  });
});

// @vitest-environment jsdom
import { undo } from "prosemirror-history";
import { AllSelection, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it } from "vitest";
import { heardKey, insertHeard, showHeard } from "./dictation";
import { docOf, newState } from "./editor";

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

/** a draft with the caret (or a selection) at these places in its text */
function draft(html: string, from?: number, to = from) {
  const view = new EditorView(document.body.appendChild(document.createElement("div")), { state: newState(docOf(html, "")) });
  if (from !== undefined) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
  views.push(view);
  return view;
}
const text = (v: EditorView) => v.state.doc.textBetween(0, v.state.doc.content.size, "\n");
const ghost = (v: EditorView) => v.dom.querySelector("[data-testid=compose-heard]")?.textContent;
const words = (w: string) => ({ words: w, hint: "Listening" });

describe("dictation in a draft (plan 587)", () => {
  it("what's heard shows at the caret and isn't in the text; the phrase is, spaced, and the next one follows it", () => {
    const v = draft("<p>Hi Marta,</p>", 10);
    showHeard(v, words(""));
    expect(ghost(v)).toBe("Listening");
    showHeard(v, words("see you"));
    expect([ghost(v), text(v)]).toEqual([" see you", "Hi Marta,"]);
    insertHeard(v, "See you Friday.");
    expect(text(v)).toBe("Hi Marta, See you Friday.");
    expect(v.state.selection.from).toBe(v.state.doc.content.size - 1);
    insertHeard(v, "Bye.");
    showHeard(v, null);
    expect([text(v), ghost(v), heardKey.getState(v.state)]).toEqual(["Hi Marta, See you Friday. Bye.", undefined, null]);
  });

  it("a phrase is one step to undo", () => {
    const v = draft("<p>Hi</p>", 3);
    showHeard(v, words("a"));
    insertHeard(v, "one");
    insertHeard(v, "two");
    undo(v.state, v.dispatch);
    expect(text(v)).toBe("Hi one");
    undo(v.state, v.dispatch);
    expect(text(v)).toBe("Hi");
  });

  it("typing elsewhere meanwhile moves its place along, and its caret stays with the one who types", () => {
    const v = draft("<p>One</p><p>Two</p>", 9);
    showHeard(v, words("three"));
    const typed = v.state.tr.insertText("Number ", 1);
    v.dispatch(typed.setSelection(TextSelection.create(typed.doc, 8)));
    const caret = v.state.selection.from;
    insertHeard(v, "three");
    expect(text(v)).toBe("Number One\nTwo three");
    expect(v.state.selection.from).toBe(caret);
  });

  it("over Select All, the phrases follow one another (plan 587's review)", () => {
    const v = draft("<p>Old text</p><p>and more</p>");
    v.dispatch(v.state.tr.setSelection(new AllSelection(v.state.doc)));
    showHeard(v, words("hello"));
    insertHeard(v, "Hello");
    insertHeard(v, "world");
    // what's typed next goes after them, over nothing
    v.dispatch(v.state.tr.insertText("!"));
    expect(text(v)).toBe("Hello world!");
  });

  it("a selection is replaced; one changed meanwhile is kept, with the words after it", () => {
    const v = draft("<p>See you Monday then</p>", 9, 15);
    showHeard(v, words("friday"));
    expect(v.dom.querySelector(".ai-fill-hidden")?.textContent).toBe("Monday");
    insertHeard(v, "Friday");
    expect(text(v)).toBe("See you Friday then");
    const w = draft("<p>See you Monday then</p>", 9, 15);
    showHeard(w, words("friday"));
    w.dispatch(w.state.tr.insertText("M", 9, 10));
    insertHeard(w, "Friday");
    expect(text(w)).toBe("See you Monday Friday then");
  });
});

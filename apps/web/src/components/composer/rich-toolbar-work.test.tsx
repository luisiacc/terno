// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, expect, it, vi } from "vitest";
import type { EditorView } from "prosemirror-view";
import { TextSelection } from "prosemirror-state";
import { undo, redo } from "prosemirror-history";
import { schema } from "@terno/richtext";
import * as editor from "./editor";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));
if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => new DOMRect();
const { RichBody } = await import("./rich");
const { createDraft, forgetDraft, setDraftTransport, useDrafts } = await import("~/lib/drafts");
const { newFields } = await import("~/lib/compose-fields");

// transforms once, outside any test's timeout
beforeAll(async () => { await import("./rich"); }, 120_000);
/** A transaction that only carries metadata (a plugin's own state: fills, gaps, a preview's marker). */
const META = "test-metadata";

it("metadata-only updates do not repeat huge-draft toolbar scans or dirty the body", async () => {
  let view: EditorView | undefined;
  const create = editor.createEditor;
  const capture = vi.spyOn(editor, "createEditor").mockImplementation((...args) => {
    const result = create(...args); view = result.view; return result;
  });
  const format = vi.spyOn(editor, "formatState");
  const host = document.body.appendChild(document.createElement("form"));
  const root = createRoot(host);
  const key = createDraft({ ...newFields(1), bodyText: Array.from({ length: 3000 }, (_, i) => `${i} authored line`).join("\n") });
  setDraftTransport(async () => null);
  const frame = () => act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
  try {
    await act(async () => root.render(<RichBody draftKey={key} placeholder="Body" />));
    await frame();
    const scan = vi.spyOn(host, "querySelector");
    const threshold = view!.props.scrollThreshold as { top: number };
    expect(threshold.top).toBe(0);
    const bar = document.createElement("div");
    bar.dataset.draftFormat = "";
    Object.defineProperty(bar, "offsetHeight", { value: 48 });
    host.prepend(bar);
    expect(threshold.top).toBe(48);
    expect(scan).not.toHaveBeenCalled();
    scan.mockRestore();
    bar.remove();
    const before = useDrafts.getState().drafts[key]!;
    const doc = view!.state.doc;
    format.mockClear();
    await act(async () => view!.dispatch(view!.state.tr.setMeta(META, 1).setMeta("addToHistory", false)));
    await frame();
    await act(async () => view!.dispatch(view!.state.tr.setMeta(META, 2).setMeta("addToHistory", false)));
    await frame();
    expect(format).toHaveBeenCalledTimes(0);
    expect(view!.state.doc).toBe(doc);
    expect(useDrafts.getState().drafts[key]).toBe(before);
    await act(async () => view!.dispatch(view!.state.tr.insertText("!")));
    await frame();
    expect(format).toHaveBeenCalledTimes(1);
    expect(useDrafts.getState().drafts[key]!.bodyVersion).toBe(before.bodyVersion);
    expect(useDrafts.getState().drafts[key]).not.toBe(before);
    format.mockClear();
    await act(async () => view!.dispatch(view!.state.tr.setSelection(TextSelection.create(view!.state.doc, 2))));
    await frame();
    expect(format).toHaveBeenCalledTimes(1);
    format.mockClear();
    await act(async () => view!.dispatch(view!.state.tr.addStoredMark(schema.marks.bold.create())));
    await frame();
    expect(format).toHaveBeenCalledTimes(1);
    expect(format.mock.results[0]!.value.bold).toBe(true);
    format.mockClear();
    await act(async () => { undo(view!.state, view!.dispatch); });
    await frame();
    expect(format).toHaveBeenCalledTimes(1);
    expect(format.mock.results[0]!.value.canRedo).toBe(true);
    format.mockClear();
    await act(async () => { redo(view!.state, view!.dispatch); });
    await frame();
    expect(format).toHaveBeenCalledTimes(1);
    expect(format.mock.results[0]!.value.canRedo).toBe(false);
    format.mockClear();
    await act(async () => useDrafts.setState(state => ({ drafts: { ...state.drafts, [key]: { ...state.drafts[key]!, sending: true } } })));
    await frame();
    expect(format).toHaveBeenCalledTimes(1);
    expect(format.mock.results[0]!.value.editable).toBe(false);
    format.mockClear();
    await act(async () => useDrafts.setState(state => ({ drafts: { ...state.drafts, [key]: { ...state.drafts[key]!, sending: false } } })));
    await frame();
    expect(format).toHaveBeenCalledTimes(1);
    expect(format.mock.results[0]!.value.editable).toBe(true);
  } finally {
    await act(async () => root.unmount()); forgetDraft(key); host.remove(); capture.mockRestore(); format.mockRestore();
  }
});

it("the selection toolbar stops following scroll when Aa opens, even with the text still selected", async () => {
  const { useFormatBar } = await import("./controller");
  const shown = useFormatBar.getState().shown;
  useFormatBar.setState({ shown: false });
  const host = document.body.appendChild(document.createElement("form"));
  const root = createRoot(host);
  const key = createDraft({ ...newFields(1), bodyText: "Selected words" });
  setDraftTransport(async () => null);
  const add = vi.spyOn(document, "addEventListener");
  const remove = vi.spyOn(document, "removeEventListener");
  const frame = () => act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
  try {
    await act(async () => root.render(<RichBody draftKey={key} placeholder="Body" />));
    const body = host.querySelector<HTMLElement>("[data-testid=compose-body]")!;
    await act(async () => {
      body.focus();
      document.getSelection()!.selectAllChildren(body.querySelector("p")!);
      document.dispatchEvent(new Event("selectionchange"));
    });
    await frame();
    expect(host.querySelector("[data-testid=selection-toolbar]")).toBeTruthy();
    const scroll = add.mock.calls.find(([type, , capture]) => type === "scroll" && capture === true);
    expect(scroll).toBeDefined();
    await act(async () => useFormatBar.setState({ shown: true }));
    await frame();
    expect(remove).toHaveBeenCalledWith(...scroll!);
  } finally {
    await act(async () => root.unmount());
    useFormatBar.setState({ shown });
    forgetDraft(key);
    host.remove();
    add.mockRestore();
    remove.mockRestore();
  }
});

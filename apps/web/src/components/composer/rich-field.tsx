import { schema } from "@terno/richtext";
import type { Node as PMNode } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { openLink } from "../mail-body";
import { EMPTY_FORMAT, registerController, type ComposerController, type FormatState } from "./controller";
import { COMMANDS, createEditor, formatState, isEmpty, linkAt, newState, sameFormat, serialize, setAlign, setMark, type EditorHooks } from "./editor";
import type { ImageHooks } from "./images";
import { LinkPopover, type LinkDraft } from "./rich";

/**
 * Plan 351: the composer's editor on a piece of rich text with no draft
 * behind it (a snippet's body, a signature in Settings or in a draft), its
 * format bar reaching it through a controller under `editorKey`. What the
 * text is (`doc`) and what is done with each change are the owner's.
 */

export interface RichFieldProps {
  /** the controller's key: the format bar's `draftKey` */
  editorKey: string;
  /** the document it starts from (made once per key) */
  doc: () => PMNode;
  onChange: () => void;
  viewRef: React.RefObject<EditorView | null>;
  label: string;
  placeholder: string;
  testId: string;
  /** classes on the editable root */
  className: string;
  /** whether it can be changed now (a draft sending can't) */
  editable?: () => boolean;
  /** what it serializes to for the format bar's Save as snippet… (images left as they are) */
  snapshot?: () => { html: string; text: string };
  images?: ImageHooks;
  files?: EditorHooks["files"];
  leave?: EditorHooks["leave"];
  onFocus?: () => void;
  onBlur?: (event: FocusEvent) => void;
}

/** A controller for an editor that only formats: no draft, no AI, no snippets. */
export function formatOnlyController(view: EditorView, o: { getState: () => FormatState; subscribe: ComposerController["subscribe"]; openLink: () => void; snapshot: () => { html: string; text: string }; editable: () => boolean }): ComposerController {
  const run = (cmd: (s: EditorState, d?: EditorView["dispatch"]) => boolean, focus = true) => {
    if (!o.editable()) return;
    cmd(view.state, view.dispatch);
    if (focus) view.focus();
  };
  return {
    run: (command) => run(COMMANDS[command]),
    setFont: (v) => run(setMark(schema.marks.font, v)),
    setSize: (v) => run(setMark(schema.marks.size, v)),
    setColor: (v, f) => run(setMark(schema.marks.color, v), f),
    setHighlight: (v, f) => run(setMark(schema.marks.highlight, v), f),
    setAlign: (v) => run(setAlign(v)),
    openLink: o.openLink,
    dropFiles: () => {},
    dropCaret: () => {},
    insertSnippet: () => null,
    snapshot: o.snapshot,
    // no AI here (plans 133, 163)
    insertGenerated: () => null,
    undoGenerated: () => null,
    restoreGenerated: () => null,
    selectText: () => false,
    sameDoc: () => false,
    bodyText: () => ({ text: "", images: false, truncated: false, runs: [], quoted: [] }),
    startFill: () => false,
    streamFill: () => {},
    commitFill: () => null,
    refill: () => null,
    endFill: () => {},
    fillRun: () => null,
    fillsSoFar: () => [],
    clearFilled: () => {},
    // dictation is the draft's (plan 587)
    heard: () => {},
    insertHeard: () => {},
    discardHeard: () => {},
    docToken: () => view.state.doc,
    // no draft: nothing is done outside its text
    stepBetween: () => {},
    subscribeDoc: () => () => {},
    empty: () => isEmpty(view.state.doc),
    focus: (where) => {
      if (where === "end" || where === "last") view.dispatch(view.state.tr.setSelection(newState(view.state.doc).selection));
      view.focus();
    },
    dom: view.dom as HTMLElement,
    getState: o.getState,
    subscribe: o.subscribe,
  };
}

export function RichField(p: RichFieldProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [link, setLink] = useState<LinkDraft | null>(null);
  const latest = useRef(p);
  latest.current = p;
  const openLinkRef = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    let format: FormatState = EMPTY_FORMAT;
    const listeners = new Set<() => void>();
    let frame = 0;
    const editable = () => latest.current.editable?.() ?? true;
    const publish = () => {
      frame = 0;
      const next = formatState(view.state, editable());
      if (sameFormat(next, format)) return;
      format = next;
      for (const l of listeners) l();
    };
    const { placeholder, label, testId, className } = latest.current;
    const editor = createEditor(mountRef.current!, {
      state: newState(latest.current.doc()),
      editable,
      attributes: { role: "textbox", tabindex: "0", "aria-multiline": "true", "aria-label": label, "aria-placeholder": placeholder, "data-placeholder": placeholder, "data-testid": testId, spellcheck: "true", class: className },
      hooks: {
        onChange: () => {
          view.dom.classList.toggle("is-empty", isEmpty(view.state.doc));
          latest.current.onChange();
        },
        onUpdate: () => {
          if (!frame) frame = requestAnimationFrame(publish);
        },
        onLink: () => openLinkRef.current(),
        openLink,
        ...(latest.current.images ? { images: latest.current.images } : {}),
        files: (files, coords) => latest.current.files?.(files, coords),
        leave: (direction) => latest.current.leave?.(direction) ?? false,
      },
    });
    const view = editor.view;
    latest.current.viewRef.current = view;
    view.dom.classList.toggle("is-empty", isEmpty(view.state.doc));
    format = formatState(view.state, editable());
    const focusIn = () => latest.current.onFocus?.();
    const focusOut = (e: FocusEvent) => latest.current.onBlur?.(e);
    view.dom.addEventListener("focus", focusIn);
    view.dom.addEventListener("blur", focusOut);
    const controller = formatOnlyController(view, {
      getState: () => format,
      subscribe: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      openLink: () => openLinkRef.current(),
      snapshot: () => latest.current.snapshot?.() ?? serialize(view.state.doc),
      editable,
    });
    const unregister = registerController(latest.current.editorKey, controller);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      view.dom.removeEventListener("focus", focusIn);
      view.dom.removeEventListener("blur", focusOut);
      unregister();
      latest.current.viewRef.current = null;
      editor.destroy();
    };
    // the editor is made once per key: its later content is its own
  }, [p.editorKey]);

  openLinkRef.current = () => {
    const view = p.viewRef.current;
    if (!view) return;
    const existing = linkAt(view.state);
    const { from, to, $from, $to } = view.state.selection;
    const range = existing ?? { from, to };
    setLink({ ...range, text: view.state.doc.textBetween(range.from, range.to), href: existing?.href ?? "", textEditable: existing !== null || $from.parent === $to.parent, editing: existing !== null });
  };
  const closeLink = () => {
    flushSync(() => setLink(null));
    p.viewRef.current?.focus();
  };

  return (
    <div className="relative">
      <div ref={mountRef} className="relative" />
      {link && p.viewRef.current && <LinkPopover view={p.viewRef.current} draft={link} onClose={closeLink} canEdit={() => latest.current.editable?.() ?? true} palette={false} />}
    </div>
  );
}

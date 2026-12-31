import "./rich.css";
import { FONT_CSS, parseHtml, HIGHLIGHT_DARK, HIGHLIGHT_HEX, HIGHLIGHT_INK, HIGHLIGHT_INK_DARK, HIGHLIGHTS, normalizeHref, TEXT_COLORS, TEXT_DARK, TEXT_HEX, schema } from "@terno/richtext";
import { formatList, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { ColorSwatch, ColorSwatches } from "@terno/ui/components/color-swatches";
import { IconButton } from "@terno/ui/components/icon-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Shortcut } from "@terno/ui/components/shortcut";
import { Toolbar, ToolbarButton, ToolbarGroup, ToolbarSeparator } from "@terno/ui/components/toolbar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { cn } from "@terno/ui/lib/utils";
import {
  ALargeSmall,
  Baseline,
  Bold,
  ChevronDown,
  Ellipsis,
  ExternalLink,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  Pencil,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  TextQuote,
  Underline,
  Undo2,
  Unlink,
} from "@terno/ui/icons";
import { TextSelection, type EditorState } from "prosemirror-state";
import { closeHistory, undo, undoDepth, redoDepth } from "prosemirror-history";
import { dropOutsideStep, hasOutsideStep, takeOutsideStep } from "./outside-step";
import { Fragment, Node as PMNode } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import { Fragment as ReactFragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { shortcutText } from "@terno/ui/components/shortcut";
import { attachBody, bodyCheckpoint, draftEditsHeld, editDraft, enterEditorBodyConstruction, keptEditorBody, landWords, materialize, retainedBodyState, useDrafts, validBodyCheckpoint, type BodyCheckpoint } from "~/lib/drafts";
import { useDraftRecovery } from "~/lib/draft-recovery-ui";
import { openedByKey } from "~/lib/input-way";
import type { AttachmentRef } from "@terno/core";
import { exposeForTests } from "~/lib/render-probe";
import { openLink } from "../mail-body";
import { togglePalette } from "~/lib/palette-open";
import { isMac } from "~/lib/select";
import { EMPTY_FORMAT, focusSignature, registerController, useController, useFormatBar, useFormatController, useFormatState, type Align, type ComposerController, type FormatCommand, type FormatState } from "./controller";
import { addAnchor, addPlaceholders, anchorPos, dropPlaceholders, dropPos, inlineFile, placeImages, type ImageHooks } from "./images";
import { attachFilesInTurn } from "~/lib/attachments";
import { imageUrl, isInlineImage, newImageCid, seedImageUrl } from "~/lib/inline-images";
import { snack } from "~/lib/snack";
import { insertSnippetTr, snippetDoc, withoutImages } from "./snippets";
import { generatedTr } from "./generated";
import { findGaps, withGaps } from "./gaps";
import { bodyText } from "./body-text";
import { fillInto, fillsOf, withFillMeta } from "./fills";
import { Transform } from "prosemirror-transform";
import { discardHeard, insertHeard, showHeard } from "./dictation";
import { refreshGlance, useAiDraftUi, useCanDraft } from "~/lib/ai-draft-state";
import { AiNoteSlot, AiPreviewSlot } from "./ai-slot";
import { useSelectionTools } from "./selection-tools";
import { applyLink, COMMANDS, createEditor, docOf, formatState, isEmpty, keepState, linkAt, newState, removeLink, sameFormat, serialize, setAlign, setMark } from "./editor";

/**
 * The rich composer (plan 16): the editable body of a draft, its format
 * bar, the link popover and the link bubble. The draft module owns saving;
 * this owns the document while it is on screen.
 */

// ── the palette as the editor shows it (the mail's own values in light themes, light inks and deep washes in dark ones)

let paletteStyled = false;
function stylePalette() {
  if (paletteStyled) return;
  paletteStyled = true;
  const rules: string[] = [];
  for (const c of TEXT_COLORS) {
    rules.push(`.rt-body [data-rt-color="${c}"]{color:${TEXT_HEX[c]}!important}`, `.dark .rt-body [data-rt-color="${c}"]{color:${TEXT_DARK[c]}!important}`);
  }
  for (const h of HIGHLIGHTS) {
    rules.push(
      // the ink too: the mark's own inline ink is the mail's (dark), which a dark theme's wash can't carry
      `.rt-body [data-rt-highlight="${h}"]{background-color:${HIGHLIGHT_HEX[h]}!important;color:${HIGHLIGHT_INK}!important}`,
      `.dark .rt-body [data-rt-highlight="${h}"]{background-color:${HIGHLIGHT_DARK[h]}!important;color:${HIGHLIGHT_INK_DARK}!important}`,
    );
  }
  const style = document.createElement("style");
  style.dataset.rtPalette = "";
  style.textContent = rules.join("\n");
  document.head.appendChild(style);
}

/** A swatch as the toolbar shows it: the editor's value for the current mode. */
const swatchText = (c: string, dark: boolean) => (dark ? TEXT_DARK : TEXT_HEX)[c as keyof typeof TEXT_HEX];
const swatchWash = (h: string, dark: boolean) => (dark ? HIGHLIGHT_DARK : HIGHLIGHT_HEX)[h as keyof typeof HIGHLIGHT_HEX];
const isDark = () => document.documentElement.classList.contains("dark");

// ── the body

/** Test builds: timings by name (window.__composer), for the perf suite. */
function probe(name: string, value: number) {
  const w = window as unknown as { __composer?: Record<string, number[]> };
  ((w.__composer ??= {})[name] ??= []).push(value);
}

let readFault = false, failedReads = 0;
if (import.meta.env.VITE_RENDER_PROBE) exposeForTests({
  composerReadFault: (enabled?: boolean) => {
    if (enabled !== undefined) { readFault = enabled; if (enabled) failedReads = 0; }
    return failedReads;
  },
});
function readBody(doc: PMNode) {
  if (import.meta.env.VITE_RENDER_PROBE && readFault) { failedReads++; throw new Error("test: composer body read failed"); }
  return serialize(doc);
}

/** Test builds: the focused editor's document, and the parser, so a round trip can compare what was written with what arrived. */
const views = new Set<EditorView>();
exposeForTests({
  composerDoc: () => [...views].find((v) => v.hasFocus())?.state.doc.toJSON() ?? null,
  // the perf suite: the caret at the end of a top-level line (or `offset` into it), in the editor's own state
  setComposerCaret: (index: number, offset?: number) => {
    const view = [...views].at(-1);
    if (!view) return false;
    const doc = view.state.doc;
    const at = index < 0 ? doc.childCount + index : index;
    let pos = 0;
    for (let i = 0; i < at; i++) pos += doc.child(i).nodeSize;
    const block = doc.child(at);
    const inside = pos + 1 + Math.min(offset ?? block.content.size, block.content.size);
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, inside)).scrollIntoView());
    return true;
  },
  parseMailHtml: (html: string) => parseHtml(html).toJSON(),
});

export interface LinkDraft {
  from: number;
  to: number;
  text: string;
  href: string;
  /** the text field shows when the range is text within one line */
  textEditable: boolean;
  editing: boolean;
}

/** Plan 586: what the empty body says: that it takes a note for AI too, wherever drafting is offered (not only when ⌘J opened it). */
function useBodyPlaceholder(draftKey: string): string {
  const mode = useDrafts((s) => s.drafts[draftKey]?.mode);
  const offered = useCanDraft({ key: draftKey });
  // over a finished draft, a question or a failure, ⌘J is theirs
  const free = useAiDraftUi((s) => s.rows[draftKey] === undefined || s.rows[draftKey] === "primed");
  const kind = mode === "new" || mode === "forward" ? mode : "reply";
  return offered && free ? t(`aiDraft.bodyHint.${kind}`, { keys: shortcutText("mod+j") }) : t(`compose.bodyPlaceholder.${kind}`);
}

export function RichBody({ draftKey, className, checkpoint }: { draftKey: string; className?: string; checkpoint?: BodyCheckpoint }) {
  const constructionOwner = useRef({}).current;
  const mountRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const version = useDrafts((s) => s.drafts[draftKey]?.bodyVersion ?? 0);
  const sending = useDrafts((s) => s.held || (s.drafts[draftKey]?.sending ?? false));
  const placeholder = useBodyPlaceholder(draftKey);
  const sendingRef = useRef(sending);
  sendingRef.current = sending;
  const canMutate = () => { const current = useDrafts.getState().drafts[draftKey]; return !!current && !current.sending && !draftEditsHeld(); };
  const versionRef = useRef(version);
  const [link, setLink] = useState<LinkDraft | null>(null);
  const [bubble, setBubble] = useState<{ from: number; to: number; href: string; top: number; left: number } | null>(null);
  const bodyRef = useRef<ReturnType<typeof attachBody> | null>(null);
  const adoptedRef = useRef<{ original: BodyCheckpoint; replay?: BodyCheckpoint } | null>(null);
  const replayFocusRef = useRef<string | null>(null);
  const openLinkRef = useRef<() => void>(() => {});
  /** recomputes the toolbar's state (a send starting or ending changes what it may do) */
  const refreshRef = useRef<() => void>(() => {});
  /** the screen-reader announcement of a new suggestion (written directly: no re-render) */
  /** plan 76: where dropped images would go (moved directly while a file is dragged over the text) */
  const caretRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    stylePalette();
    const mount = mountRef.current!;
    const d = useDrafts.getState().drafts[draftKey];
    if (!d) return;
    const construction = enterEditorBodyConstruction(draftKey, constructionOwner);
    let constructed = false;
    try {
      versionRef.current = d.bodyVersion;
      const replay = checkpoint && adoptedRef.current?.original === checkpoint ? adoptedRef.current.replay : undefined;
      const lease = replay ?? checkpoint;
      if (checkpoint && (!lease || lease.key !== draftKey || !validBodyCheckpoint(lease) || (useDraftRecovery.getState().checkpoint !== checkpoint && (!replay || useDraftRecovery.getState().checkpoint !== undefined)) || !useDraftRecovery.getState().open)) throw new Error("Draft checkpoint is no longer available");
      const retained = lease ? undefined : retainedBodyState<EditorState>(draftKey, d.bodyVersion);
      const kept = lease || retained ? undefined : keptEditorBody(draftKey, d.bodyVersion);
      const state = lease ? lease.retained.state as EditorState : (retained ?? kept?.state as EditorState | undefined) ?? newState(docOf(d.bodyHtml, d.bodyText));
      construction.supplyState(lease || retained ? "other" : kept ? "kept" : "raw", state, state.doc, kept);
      let format: FormatState = EMPTY_FORMAT;
      const listeners = new Set<() => void>();
      const docListeners = new Set<() => void>();
      let frame = 0;
      let focusedOnce = false;
      let formatted: { state: EditorState; editable: boolean; undo: number; redo: number; outside: boolean } | undefined;
      // the toolbar's state, once per frame at most (a long selection is walked once, not per transaction)
      const publish = () => {
        frame = 0;
        const view = viewRef.current;
        if (!view) return;
        const state = view.state;
        const editable = !sendingRef.current && !draftEditsHeld();
        const undo = undoDepth(state), redo = redoDepth(state), outside = hasOutsideStep(draftKey, state.doc);
        // a transaction with only metadata (fills, gaps, a preview) changes no toolbar input: a huge selection isn't walked again
        if (!formatted || state.doc !== formatted.state.doc || !state.selection.eq(formatted.state.selection) || state.storedMarks !== formatted.state.storedMarks || editable !== formatted.editable || undo !== formatted.undo || redo !== formatted.redo || outside !== formatted.outside) {
          const t0 = performance.now();
          // Undo also takes back a step outside the text (Remove quoted text) while nothing was typed since
          const next = formatState(state, editable);
          if (outside && editable) next.canUndo = true;
          if (import.meta.env.VITE_RENDER_PROBE) probe("format", performance.now() - t0);
          formatted = { state, editable, undo, redo, outside };
          if (!sameFormat(next, format)) {
            format = next;
            for (const l of listeners) l();
          }
        }
        updateBubble(view, format);
      };
      const schedule = () => {
        if (!frame) frame = requestAnimationFrame(publish);
      };
      // the placeholder, and (thousands of lines) skipping layout for lines off screen
      const emptyClass = (view: EditorView) => {
        view.dom.classList.toggle("is-empty", serializeEmpty(view.state));
        view.dom.classList.toggle("rt-huge", view.state.doc.childCount > HUGE_BLOCKS);
      };
      const editor = createEditor(mount, {
        state,
        editable: canMutate,
        attributes: {
          role: "textbox",
          tabindex: "0",
          "aria-multiline": "true",
          "aria-keyshortcuts": "Alt+F10",
          "aria-label": t("compose.body"),
          "aria-placeholder": placeholder,
          "data-placeholder": placeholder,
          "data-testid": "compose-body",
          spellcheck: "true",
          // a huge draft skips its lines off screen from the first style pass on: anything that reads style or layout
          // before emptyClass() runs would otherwise style every line (typing then cost twice as much, plan 16)
          class: cn("rt-body type-body", className, state.doc.childCount > HUGE_BLOCKS && "rt-huge"),
        },
        hooks: {
          onChange: () => {
            if (import.meta.env.VITE_RENDER_PROBE) probe("tx", performance.now());
            construction.changed();
            bodyRef.current?.changed();
            if (viewRef.current) emptyClass(viewRef.current);
            for (const l of docListeners) l();
          },
          onUpdate: schedule,
          onLink: () => openLinkRef.current(),
          openLink,
          images: imageHooks(draftKey),
          files: (files, coords) => { if (viewRef.current) void placeFiles(draftKey, viewRef.current, files, coords, canMutate); },
          copied: (files) => { if (viewRef.current) void placeFiles(draftKey, viewRef.current, files, null, canMutate); },
          // plan 351: ↓ on the last line, into the signature
          leave: (direction) => direction === "down" && focusSignature(draftKey),
          // what was done last outside the text (Remove quoted text) goes back first, while nothing was typed since
          undo: () => !!viewRef.current && canMutate() && takeOutsideStep(draftKey, viewRef.current.state.doc),
        },
      });
      const view = editor.view;
      let unregister: (() => void) | undefined;
      try {
        viewRef.current = view;
        views.add(view);
        liveViews.set(draftKey, view);
        emptyClass(view);
        const focus = (where: "end" | "keep" | "last" = "keep") => {
          if (!canMutate()) return;
          if ((where === "end" && !focusedOnce) || where === "last") view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
          focusedOnce = true;
          view.focus();
        };
        const controller: ComposerController = {
          run: (command: FormatCommand) => {
            // nothing changes under a send in flight (the draft is sending what is there now)
            if (!canMutate()) return;
            // the format bar's Undo as ⌘Z: a step outside the text first (Codex's code review)
            if (!(command === "undo" && takeOutsideStep(draftKey, view.state.doc))) COMMANDS[command](view.state, view.dispatch, view);
            view.focus();
          },
          setFont: (v) => run(setMark(schema.marks.font, v)),
          setSize: (v) => run(setMark(schema.marks.size, v)),
          setColor: (v, f) => run(setMark(schema.marks.color, v), f),
          setHighlight: (v, f) => run(setMark(schema.marks.highlight, v), f),
          setAlign: (v: Align) => run(setAlign(v)),
          openLink: () => openLinkRef.current(),
          dropFiles: (files, coords) => void placeFiles(draftKey, view, files, coords, canMutate),
          dropCaret: (coords) => showDropCaret(view, caretRef.current, wrapRef.current, coords),
          insertSnippet: (html, body, values, o) => {
            if (!canMutate()) return null;
            const { $from, $to } = view.state.selection;
            const before = $from.parent.textBetween(0, $from.parentOffset, "", "\n").split("\n").at(-1), after = $to.parent.textBetween($to.parentOffset, $to.parent.content.size, "", "\n").split("\n")[0];
            const text = o?.ownLines ? `${before?.trim() ? "\n" : ""}${body}${after?.trim() ? "\n" : ""}` : body;
            view.dispatch(insertSnippetTr(view.state, snippetDoc(html, text), values));
            // and what's typed next is a step of its own
            view.dispatch(closeHistory(view.state.tr));
            focusedOnce = true;
            view.focus();
            const made = view.state.doc;
            return { undo: () => viewRef.current === view && view.state.doc === made && canMutate() && undo(view.state, view.dispatch) };
          },
          snapshot: () => serialize(withoutImages(view.state.doc)),
          insertGenerated: (text, how, placeholder, gaps) => {
            if (!canMutate()) return null;
            const hadFocus = view.hasFocus();
            const before = view.state.doc;
            const tr = withGaps(generatedTr(view.state, text, how, placeholder), gaps ?? []);
            // only someone in the text has their view moved: reading the conversation, it stays where it is
            view.dispatch(hadFocus ? tr.scrollIntoView() : tr);
            // and what's typed next is a step of its own
            view.dispatch(closeHistory(view.state.tr));
            focusedOnce = true;
            return { doc: view.state.doc, before };
          },
          restoreGenerated: (before) => {
            if (viewRef.current !== view || !canMutate() || !(before instanceof PMNode)) return null;
            const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, before.content);
            tr.setSelection(TextSelection.atEnd(tr.doc));
            view.dispatch(closeHistory(tr));
            view.dispatch(closeHistory(view.state.tr));
            return { doc: view.state.doc };
          },
          sameDoc: (doc) => doc instanceof PMNode && view.state.doc.content.size === doc.content.size && view.state.doc.eq(doc),
          bodyText: (limit) => bodyText(view.state.doc, limit),
          startFill: (run, gaps) => {
            if (viewRef.current !== view) return false;
            view.dispatch(withFillMeta(view.state.tr, { start: { run, gaps: [...gaps] } }));
            return true;
          },
          streamFill: (run, n, text, done) => {
            if (viewRef.current !== view || fillsOf(view.state).run !== run) return;
            view.dispatch(withFillMeta(view.state.tr, { stream: { run, n, text, done } }));
          },
          fillRun: () => fillsOf(view.state).run,
          fillsSoFar: (run) => {
            const st = fillsOf(view.state);
            if (st.run !== run) return [];
            const out: (string | null)[] = [];
            for (const g of st.gaps) out[g.n - 1] = g.done && !g.spoiled ? g.text : null;
            return out;
          },
          commitFill: (run, fills, o = {}) => {
            const st = fillsOf(view.state);
            if (viewRef.current !== view || st.run !== run || !canMutate()) return null;
            const before = view.state.doc;
            const live = st.gaps.filter((g) => !g.spoiled && g.to > g.from);
            const chosen = live.filter((g) => !!fills[g.n - 1] && (!o.onlyDone || g.done));
            const { tr, filled } = fillInto(view.state.tr, before, chosen.map((g) => ({ from: g.from, to: g.to, text: fills[g.n - 1]! })));
            const left = live.filter((g) => !chosen.includes(g)).map((g) => before.textBetween(g.from, g.to));
            view.dispatch(closeHistory(withGaps(withFillMeta(tr, { stop: run }), left)));
            view.dispatch(withFillMeta(closeHistory(view.state.tr), { filled }));
            focusedOnce = true;
            return { doc: view.state.doc, before, gaps: live.map((g) => ({ from: g.from, to: g.to })), applied: chosen.length, left };
          },
          refill: (base, gaps, fills) => {
            if (viewRef.current !== view || !canMutate() || !(base instanceof PMNode)) return null;
            const before = view.state.doc;
            const chosen = gaps.flatMap((g, i) => (fills[i] ? [{ from: g.from, to: g.to, text: fills[i] }] : []));
            const t = new Transform(base);
            const { filled } = fillInto(t, base, chosen);
            const left = gaps.filter((_, i) => !fills[i]).map((g) => base.textBetween(g.from, g.to));
            const tr = view.state.tr.replaceWith(0, before.content.size, t.doc.content);
            tr.setSelection(TextSelection.atEnd(tr.doc));
            view.dispatch(closeHistory(withGaps(tr, left)));
            view.dispatch(withFillMeta(closeHistory(view.state.tr), { filled }));
            return { doc: view.state.doc, before, applied: chosen.length, left };
          },
          endFill: (run) => {
            if (viewRef.current !== view || fillsOf(view.state).run !== run) return;
            view.dispatch(withFillMeta(view.state.tr, { stop: run }));
          },
          clearFilled: () => {
            if (viewRef.current !== view || !fillsOf(view.state).filled.length) return;
            view.dispatch(withFillMeta(view.state.tr, { clearFilled: true }));
          },
          selectText: (text) => {
            const at = findGaps(view.state.doc, [text])[0];
            if (!at || viewRef.current !== view) return false;
            view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at.from, at.to)).scrollIntoView());
            return true;
          },
          undoGenerated: (doc) => {
            if (viewRef.current !== view || view.state.doc !== doc || !canMutate() || !undo(view.state, view.dispatch)) return null;
            return { doc: view.state.doc };
          },
          heard: (heard) => {
            if (viewRef.current === view && canMutate()) showHeard(view, heard);
          },
          insertHeard: (phrase) => {
            if (viewRef.current !== view || !canMutate()) return;
            insertHeard(view, phrase);
            focusedOnce = true;
          },
          discardHeard: () => {
            if (viewRef.current === view && canMutate()) discardHeard(view);
          },
          docToken: () => view.state.doc,
          stepBetween: () => view.dispatch(closeHistory(view.state.tr)),
          subscribeDoc: (l) => {
            docListeners.add(l);
            return () => docListeners.delete(l);
          },
          empty: () => isEmpty(view.state.doc),
          focus,
          dom: view.dom as HTMLElement,
          getState: () => format,
          subscribe: (l) => {
            listeners.add(l);
            return () => listeners.delete(l);
          },
        };
        function run(cmd: (s: EditorState, d?: EditorView["dispatch"]) => boolean, focusAfter = true) {
          if (!canMutate()) return;
          cmd(view.state, view.dispatch);
          if (focusAfter) view.focus();
        }
        format = formatState(view.state, !sendingRef.current && !draftEditsHeld());
        refreshRef.current = schedule;
        const replayFocus = replayFocusRef.current === draftKey && document.activeElement === document.body;
        replayFocusRef.current = null;
        if (replayFocus) focus("keep");
        unregister = registerController(draftKey, controller);
        if (checkpoint && ((useDraftRecovery.getState().checkpoint !== checkpoint && (!replay || useDraftRecovery.getState().checkpoint !== undefined)) || !useDraftRecovery.getState().open)) throw new Error("Draft checkpoint is no longer available");
        bodyRef.current = attachBody(draftKey, () => {
          const t0 = performance.now();
          const state = view.state;
          const out = readBody(state.doc);
          if (import.meta.env.VITE_RENDER_PROBE) probe("serialize", performance.now() - t0);
          return { ...out, editor: { state, doc: state.doc } };
        }, { checkpoint: lease, editor: construction });
        if (checkpoint) useDraftRecovery.setState({ checkpoint: undefined });
        constructed = true;
        return () => {
          // plan 587: what was being said goes in before the editor goes
          landWords(draftKey);
          if (frame) cancelAnimationFrame(frame);
          replayFocusRef.current = view.dom.contains(document.activeElement) ? draftKey : null;
          const state = view.state;
          const entry = keepState(draftKey, state, versionRef.current);
          bodyRef.current?.dispose({ state, version: versionRef.current, editor: entry, read: () => ({ ...readBody(state.doc), editor: { state, doc: state.doc } }) });
          if (checkpoint) {
            const next = bodyCheckpoint(draftKey);
            adoptedRef.current = { original: checkpoint, replay: next?.retained.state === state ? next : undefined };
          }
          bodyRef.current = null;
          dropOutsideStep(draftKey);
          unregister?.();
          viewRef.current = null;
          views.delete(view);
          if (liveViews.get(draftKey) === view) liveViews.delete(draftKey);
          editor.destroy();
        };
      } catch (error) {
        if (frame) cancelAnimationFrame(frame);
        unregister?.();
        viewRef.current = null;
        views.delete(view);
        if (liveViews.get(draftKey) === view) liveViews.delete(draftKey);
        editor.destroy();
        throw error;
      }
    } finally { construction.close(constructed); }
  }, [draftKey]);

  // a body set from elsewhere (a conversion's undo, an import): the editor shows it
  useEffect(() => {
    const view = viewRef.current;
    if (!view || version === versionRef.current) return;
    versionRef.current = version;
    const d = useDrafts.getState().drafts[draftKey];
    if (!d) return;
    const construction = enterEditorBodyConstruction(draftKey, constructionOwner);
    let complete = false;
    try {
      const state = newState(docOf(d.bodyHtml, d.bodyText));
      construction.supplyState("raw", state, state.doc);
      view.updateState(state);
      view.dom.classList.toggle("is-empty", serializeEmpty(view.state));
      bodyRef.current?.reset(construction);
      refreshGlance(draftKey);
      complete = true;
    } finally { construction.close(complete); }
  }, [version, draftKey]);

  // read-only while its send is in flight (edits would be dropped)
  useEffect(() => {
    viewRef.current?.setProps({ editable: canMutate });
    refreshRef.current();
  }, [sending]);

  // plan 586: AI turned on or off while the draft is open changes what the empty body says
  useLayoutEffect(() => {
    const dom = viewRef.current?.dom;
    dom?.setAttribute("aria-placeholder", placeholder);
    dom?.setAttribute("data-placeholder", placeholder);
  }, [placeholder]);

  const selectionTools = useSelectionTools(viewRef, wrapRef, refreshRef, draftKey);
  function updateBubble(view: EditorView, format: FormatState) {
    const wrap = wrapRef.current;
    const at = format.link ? linkAt(view.state) : null;
    if (selectionTools.update(view, at, format.selectedText) || !at || !wrap?.contains(document.activeElement)) return setBubble((b) => (b ? null : b));
    const start = view.coordsAtPos(at.from);
    const box = wrap.getBoundingClientRect();
    // a bubble below the last visible line would be cut off under a draft's own scroller (plan 130), or sit on the foot
    // that sticks in the reader (plan 158): above it, if it fits there
    const scroller = bubbleBounds(wrap);
    const above = scroller && start.bottom + 4 + BUBBLE_HEIGHT > scroller.bottom && start.top - 4 - BUBBLE_HEIGHT >= scroller.top;
    const top = above ? start.top - box.top - 4 - BUBBLE_HEIGHT : start.bottom - box.top + 4;
    const left = Math.max(0, Math.min(start.left - box.left, box.width - 280));
    setBubble((b) => (b && b.from === at.from && b.to === at.to && b.href === at.href && b.top === top && b.left === left ? b : { ...at, top, left }));
  }

  // Aa raises a foot that sticks over the text: the caret stays clear of it (plan 158)
  const formatBarShown = useFormatBar((s) => s.shown);
  useEffect(() => {
    const view = viewRef.current;
    refreshRef.current();
    if (!view?.hasFocus()) return;
    const frame = requestAnimationFrame(() => view.dispatch(view.state.tr.scrollIntoView()));
    return () => cancelAnimationFrame(frame);
  }, [formatBarShown]);

  // an open bubble follows the scroller: which side has room changes as the link moves (nothing runs while none is open)
  const bubbleOpen = bubble !== null;
  useEffect(() => {
    const scroller = bubbleOpen ? wrapRef.current?.closest("[data-draft-scroll], [data-reader-scroller]") : null;
    if (!scroller) return;
    const place = () => refreshRef.current();
    scroller.addEventListener("scroll", place, { passive: true });
    const resized = new ResizeObserver(place);
    resized.observe(scroller);
    // Aa raises the composer's foot under it, with nothing else moving
    const foot = wrapRef.current?.closest("form")?.querySelector("[data-draft-foot]");
    if (foot) resized.observe(foot);
    return () => { scroller.removeEventListener("scroll", place); resized.disconnect(); };
  }, [bubbleOpen]);

  openLinkRef.current = () => {
    const view = viewRef.current;
    if (!view || !canMutate()) return;
    const { state } = view;
    const existing = linkAt(state);
    const { from, to, $from, $to } = state.selection;
    const range = existing ?? { from, to };
    const sameLine = existing !== null || $from.parent === $to.parent;
    setBubble(null);
    setLink({ ...range, text: state.doc.textBetween(range.from, range.to), href: existing?.href ?? "", textEditable: sameLine, editing: existing !== null });
  };

  const closeLink = () => {
    // gone first, then focus: a popover still mounted would keep (or hand back) focus, and the next keys would miss the text
    flushSync(() => setLink(null));
    viewRef.current?.focus();
  };

  return (
    // a grid so plan 133's preview can share the editor's cell: its height is theirs together, and nothing jumps at commit
    <div ref={wrapRef} className="relative grid grid-cols-[minmax(0,1fr)]">
      <div ref={mountRef} className="relative [grid-area:1/1]" data-editor-mount />
      <AiPreviewSlot draftKey={draftKey} className={className} />
      <AiNoteSlot draftKey={draftKey} />
      <div ref={caretRef} className="rt-drop-caret" aria-hidden="true" data-testid="compose-drop-caret" hidden />
      {link && viewRef.current && <LinkPopover view={viewRef.current} draft={link} onClose={closeLink} canEdit={canMutate} />}
      {selectionTools.target && !formatBarShown && !sending && !link && viewRef.current && (
        <SelectionToolbar draftKey={draftKey} tools={selectionTools} view={viewRef.current} />
      )}
      {bubble && !link && viewRef.current && (
        <LinkBubble
          href={bubble.href}
          top={bubble.top}
          left={bubble.left}
          onOpen={() => openLink(bubble.href)}
          onEdit={() => openLinkRef.current()}
          onRemove={() => {
            if (!canMutate()) return;
            removeLink(viewRef.current!, bubble);
            viewRef.current!.focus();
          }}
        />
      )}
    </div>
  );
}

// ── plan 76: files dropped or pasted into the text

/** the editor on screen for each draft (a staged image goes into whichever shows the draft when it is ready) */
const liveViews = new Map<string, EditorView>();

function imageHooks(draftKey: string): ImageHooks {
  const ref = (cid: string) => useDrafts.getState().drafts[draftKey]?.attachments?.find((a) => a.contentId === cid);
  return {
    known: (cid) => ref(cid) !== undefined,
    url: (cid) => {
      const d = useDrafts.getState().drafts[draftKey];
      const r = ref(cid);
      return d && r ? imageUrl(d.accountId, r) : null;
    },
  };
}

/**
 * Files dropped on the text (at the pointer) or pasted (at the caret): the
 * images show there at once, dimmed, while they are staged, then are part of
 * the text (one undo step); the rest attach as chips. One staging at a time
 * per draft, as with the paperclip.
 */
/** Where a link's bubble has room: its draft's own scroller, or the reader down to the composer's foot. */
function bubbleBounds(wrap: HTMLElement): { top: number; bottom: number } | null {
  const own = wrap.closest("[data-draft-scroll]");
  const bar = wrap.previousElementSibling?.matches("[data-draft-format]") ? wrap.previousElementSibling.getBoundingClientRect() : null;
  if (own) {
    const view = own.getBoundingClientRect();
    return { top: Math.max(view.top, bar?.bottom ?? 0), bottom: view.bottom };
  }
  const reader = wrap.closest("[data-reader-scroller]")?.getBoundingClientRect();
  if (!reader) return null;
  const foot = wrap.closest("form")?.querySelector("[data-draft-foot]")?.getBoundingClientRect();
  return { top: Math.max(reader.top, bar?.bottom ?? 0), bottom: foot ? Math.min(reader.bottom, foot.top) : reader.bottom };
}

async function placeFiles(draftKey: string, view: EditorView, given: File[] | Promise<File[]>, coords: { x: number; y: number } | null, canMutate: () => boolean): Promise<void> {
  if (!canMutate() || (Array.isArray(given) && !given.length)) return;
  // plan 468: a Finder copy's files arrive once read from the clipboard: the draft is adding files from the paste on (Send
  // and a quit wait), and the caret's spot is held for its images, through what is typed meanwhile
  const copied = !Array.isArray(given);
  const anchor = copied ? addAnchor(view, dropPos(view, null)) : null;
  let pending: { id: string; url: string; width: null }[] = [];
  try {
    // what our reader shows inline goes in the text (a photo too big for it, scaled down); the rest attaches.
    // Queued at once, the draft is adding files from the drop on (Send waits) while that is worked out.
    const prepared = Promise.resolve(given).then(async (arrived) => {
      let files = arrived;
      // a pasted screenshot is "image.png" each time: numbered, so the recipient can tell them apart (a Finder copy keeps its names)
      if (!coords && !copied) {
        const taken = new Set(useDrafts.getState().drafts[draftKey]?.attachments?.map((a) => a.filename));
        let n = 1;
        files = files.map((f) => {
          if (!/^image\.(png|jpe?g|gif)$/i.test(f.name)) return f;
          let name: string;
          do name = `${t("compose.pastedImage", { n: n++ })}.${f.name.split(".").pop()}`; while (taken.has(name));
          taken.add(name);
          return new File([f], name, { type: f.type });
        });
      }
      // at once, at the pointer (or the caret): each image dimmed in its spot, following the edits around it
      const spots = files.map((f) => (isInlineImage(f) ? { id: crypto.randomUUID(), url: URL.createObjectURL(f), width: null } : null));
      pending = spots.filter((p) => p !== null);
      // the editor showing the draft now: reopened while a paste was read, its kept state holds the anchor (Codex review)
      const live = liveViews.get(draftKey);
      const at = copied && live && !live.isDestroyed ? live : view;
      if (pending.length && !at.isDestroyed) {
        addPlaceholders(at, anchor ? anchorPos(at, anchor) : dropPos(at, coords), pending);
        // (a paste is where the caret is already: it keeps the focus wherever the user has moved it since)
        if (!copied) at.focus();
      }
      const ready = await Promise.all(files.map((f, i) => (spots[i] ? inlineFile(f) : null)));
      const attach = spots.flatMap((p, i) => (p && !ready[i] ? [p.id] : []));
      if (attach.length) {
        dropPlaceholders(at, attach);
        // the pill said it would go in the text: say why it didn't
        const names = files.filter((_, i) => spots[i] && !ready[i]).map((f) => f.name);
        snack(t("compose.drop.attachedInstead", { names: formatList(names), count: names.length }));
      }
      const staged = files.map((f, i) => ready[i]?.file ?? f);
      return {
        files: staged,
        o: {
          contentIds: ready.map((r) => (r ? newImageCid() : null)),
          placed: (refs: AttachmentRef[]) => {
            const nodes: { id: string; node: PMNode }[] = [];
            refs.forEach((r, i) => {
              if (!r.contentId) return;
              seedImageUrl(r.assetId, staged[i]!);
              nodes.push({ id: spots[i]!.id, node: schema.nodes.image.create({ cid: r.contentId, alt: r.filename, width: ready[i]!.width }) });
            });
            if (nodes.length) placeStaged(draftKey, view, nodes);
          },
        },
      };
    });
    await attachFilesInTurn(draftKey, prepared);
  } finally {
    const held = [...(anchor ? [anchor] : []), ...pending.map((p) => p.id)];
    // from the editor now showing the draft too: reopened meanwhile, its kept state carries them (Codex review)
    if (held.length) for (const v of new Set([view, liveViews.get(draftKey)])) if (v) dropPlaceholders(v, held);
    // (the placeholders' own: a placed image is shown from its asset's URL)
    for (const p of pending) URL.revokeObjectURL(p.url);
  }
}

/** Staged images into the draft's text: its editor on screen (where they were dropped, or the end), else its stored body. */
function placeStaged(draftKey: string, dropped: EditorView, nodes: { id: string; node: PMNode }[]): void {
  const view = liveViews.get(draftKey);
  if (view === dropped && !view.isDestroyed) return placeImages(view, nodes);
  // reopened since: its kept state carries their placeholders, where they were dropped (else they join the end)
  if (view && !view.isDestroyed) return placeImages(view, nodes);
  // the draft was closed while they were staged: they join the end of its text (never a file the text doesn't show)
  const d = materialize(draftKey);
  if (!d) return;
  const doc = docOf(d.bodyHtml, d.bodyText);
  const last = doc.lastChild!;
  const lines = last.type === schema.nodes.paragraph && last.childCount === 0
    ? doc.content.replaceChild(doc.childCount - 1, last.copy(Fragment.from(nodes.map((n) => n.node))))
    : doc.content.addToEnd(schema.nodes.paragraph.create(null, nodes.map((n) => n.node)));
  const body = serialize(doc.copy(lines));
  editDraft(draftKey, { bodyHtml: body.html, bodyText: body.text });
}

/** The drop caret at the spot an image dropped at these coordinates would take (hidden for null). */
function showDropCaret(view: EditorView, caret: HTMLDivElement | null, wrap: HTMLDivElement | null, coords: { x: number; y: number } | null): void {
  if (!caret || !wrap) return;
  if (!coords || view.isDestroyed) { caret.hidden = true; return; }
  const at = view.coordsAtPos(dropPos(view, coords));
  const box = wrap.getBoundingClientRect();
  caret.style.transform = `translate(${Math.round(at.left - box.left)}px, ${Math.round(at.top - box.top)}px)`;
  caret.style.height = `${Math.max(12, at.bottom - at.top)}px`;
  caret.hidden = false;
}

/** Past this many lines a draft is "huge": its lines off screen skip layout (a keystroke at 2 MB went from ~56 to ~7 ms). */
const HUGE_BLOCKS = 2000;

/** The placeholder shows on an empty body (one empty line): checked in O(1), never by serializing. */
const serializeEmpty = (state: EditorState): boolean => isEmpty(state.doc);

// ── links

/** `palette`: ⌘K goes on to the palette (a draft's; not the snippet editor's, inside Settings) */
export function LinkPopover({ view, draft, onClose, canEdit, palette = true }: { view: EditorView; draft: LinkDraft; onClose: () => void; canEdit: () => boolean; palette?: boolean }) {
  const id = useId();
  const [text, setText] = useState(draft.text);
  const [href, setHref] = useState(draft.href);
  const [error, setError] = useState(false);
  // plan 460: mounted for each opening; ⌘L's is there at once, the toolbar's click still pops it
  const [still] = useState(openedByKey);
  const urlRef = useRef<HTMLInputElement>(null);
  // anchored to the selection's start (its line), where the link goes
  const anchor = useRef({
    getBoundingClientRect: () => {
      const a = view.coordsAtPos(draft.from);
      const b = view.coordsAtPos(draft.to);
      const sameLine = Math.abs(a.top - b.top) < 4;
      const left = a.left;
      const right = sameLine ? Math.max(b.right, a.left + 1) : a.left + 1;
      return new DOMRect(left, a.top, right - left, a.bottom - a.top);
    },
  }).current;

  const apply = () => {
    if (!canEdit()) return;
    const normalized = normalizeHref(href);
    if (!normalized) {
      setError(true);
      urlRef.current?.focus();
      return;
    }
    applyLink(view, draft, normalized, draft.textEditable ? text : undefined);
    onClose();
  };
  const keys = (e: React.KeyboardEvent) => {
    // the popover owns Enter and Escape: never the composer's send or collapse
    if (e.nativeEvent.isComposing) return;
    // plan 88: ⌘K goes on to the palette, for this draft (focus back in its text first)
    if (palette && e.key.toLowerCase() === "k" && (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      togglePalette();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      apply();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };
  const field = "h-8 w-full rounded-md bg-background px-2.5 text-sm outline-none shadow-hairline placeholder:text-placeholder aria-invalid:ring-2 aria-invalid:ring-destructive/40";

  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverContent still={still} anchor={anchor} side="bottom" align="start" sideOffset={6} initialFocus={urlRef} finalFocus={false} className="w-80 gap-2.5" data-testid="link-popover" aria-labelledby={`${id}-title`} onKeyDown={keys}>
        <div id={`${id}-title`} className="text-xs font-medium text-muted-foreground">
          {draft.editing ? t("compose.link.edit") : t("compose.link.insert")}
        </div>
        {draft.textEditable && (
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{t("compose.link.text")}</span>
            <input data-testid="link-text" className={field} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
          </label>
        )}
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">{t("compose.link.url")}</span>
          <input
            ref={urlRef}
            data-testid="link-url"
            className={field}
            value={href}
            placeholder={t("compose.link.urlPlaceholder")}
            onChange={(e) => {
              setHref(e.target.value);
              setError(false);
            }}
            aria-invalid={error || undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
          />
        </label>
        {error && (
          <p id={`${id}-error`} role="alert" className="text-xs text-destructive-ink" data-testid="link-error">
            {t("compose.link.invalid")}
          </p>
        )}
        <div className="flex justify-end gap-1.5 pt-0.5">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} data-testid="link-cancel">
            {t("common.cancel")}
          </Button>
          <Button type="button" size="sm" onClick={apply} disabled={!href.trim()} data-testid="link-apply">
            {t("compose.link.apply")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Under a link the caret is in: where it goes, open, edit, remove. In the editor's flow, so Tab reaches it. */
/** The link bubble's height: one row of `icon-xs` buttons in its `py-0.5`. */
const BUBBLE_HEIGHT = 28;

function LinkBubble({ href, top, left, onOpen, onEdit, onRemove }: { href: string; top: number; left: number; onOpen: () => void; onEdit: () => void; onRemove: () => void }) {
  const keep = (e: React.MouseEvent) => e.preventDefault();
  return (
    <div
      role="group"
      aria-label={t("compose.link.bubble", { href: href.replace(/^mailto:/, "") })}
      data-testid="link-bubble"
      style={{ top, left }}
      // plan 460: the caret brings it, so it's there at once (no fade trailing the arrow keys)
      className="absolute z-20 flex max-w-[280px] items-center gap-0.5 rounded-lg surface-glass py-0.5 pr-0.5 pl-2 text-xs shadow-popover"
    >
      <Button variant="link" onMouseDown={keep} onClick={onOpen} className="min-w-0 shrink text-xs" data-testid="link-bubble-open" title={href}>
        <span className="truncate">{href.replace(/^mailto:/, "")}</span>
      </Button>
      <span className="mx-1 h-3.5 w-(--hairline-w) shrink-0 bg-hairline" />
      <IconButton size="icon-xs" tooltipSide="bottom" onMouseDown={keep} onClick={onOpen} label={t("compose.link.open")}>
        <ExternalLink className="size-3.5" />
      </IconButton>
      <IconButton size="icon-xs" tooltipSide="bottom" onMouseDown={keep} onClick={onEdit} label={t("compose.link.edit")} data-testid="link-bubble-edit">
        <Pencil className="size-3.5" />
      </IconButton>
      <IconButton size="icon-xs" tooltipSide="bottom" onMouseDown={keep} onClick={onRemove} label={t("compose.link.remove")} data-testid="link-bubble-remove">
        <Unlink className="size-3.5" />
      </IconButton>
    </div>
  );
}

// ── the format bar

const tool =
  "inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-0.5 rounded-md px-1 text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground data-[popup-open]:bg-foreground/[0.06] data-[popup-open]:text-foreground data-disabled:pointer-events-none data-disabled:opacity-35 [&_svg]:size-4 [&_svg]:[--icon-line:var(--icon-line-toolbar)]";
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

function Tip({ label, keys, children }: { label: string; keys?: string; children: React.ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent>
        {label}
        {keys && <Shortcut keys={keys} />}
      </TooltipContent>
    </Tooltip>
  );
}

function Tool({ label, keys, pressed, disabled, onRun, testId, children }: { label: string; keys?: string; pressed?: boolean; disabled?: boolean; onRun: () => void; testId: string; children: ReactNode }) {
  return (
    <Tip label={label} keys={keys}>
      <ToolbarButton type="button" aria-label={label} aria-pressed={pressed} disabled={disabled} onMouseDown={keepFocus} onClick={onRun} data-testid={testId} className={tool}>
        {children}
      </ToolbarButton>
    </Tip>
  );
}

/** A menu of exclusive values (font, size, alignment): picks apply to the selection, focus goes back to the text. */
function ValueMenu<V extends string>({ label, name, value, items, onPick, trigger, testId, c }: { label: string; name?: string; value: V; items: { value: V; label: string; className?: string; style?: React.CSSProperties; icon?: ReactNode }[]; onPick: (v: V) => void; trigger: ReactNode; testId: string; c: ComposerController }) {
  return (
    // closing (a pick, Esc, a click away) puts focus back in the text at once: keys typed right after must not reach the page
    <DropdownMenu onOpenChange={(open) => !open && c.focus()}>
      <Tip label={label}>
        <ToolbarButton type="button" aria-label={name ?? label} onMouseDown={keepFocus} data-testid={testId} className={tool} render={<DropdownMenuTrigger />}>
          {trigger}
          <ChevronDown className="size-3! text-muted-foreground" />
        </ToolbarButton>
      </Tip>
      <DropdownMenuContent align="start" className="w-auto min-w-40" data-own-keys finalFocus={() => c.dom} data-testid={`${testId}-menu`}>
        <DropdownMenuRadioGroup value={value} onValueChange={(v) => onPick(v as V)}>
          {items.map((i) => (
            <DropdownMenuRadioItem key={i.value} value={i.value} closeOnClick className={i.className} style={i.style} data-testid={`${testId}-${i.value}`}>
              {i.icon}
              {i.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "none" as the swatches' value (a radio's value is never null) */
const NO_COLOR = "none";

/** A labelled row of color swatches: one radio group (the shared swatches), arrows move and pick, as in any palette. */
function Swatches({ label, value, options, onPick, kind }: { label: string; value: string | null; options: readonly string[]; onPick: (v: string | null) => void; kind: "text" | "highlight" }) {
  const dark = isDark();
  const all = [null, ...options];
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground" id={`sw-${kind}`}>
        {label}
      </span>
      <ColorSwatches aria-labelledby={`sw-${kind}`} value={value ?? NO_COLOR} onValueChange={(v) => onPick(v === NO_COLOR ? null : (v as string))} className="flex-nowrap gap-1">
        {all.map((v) => {
          const name = v === null ? (kind === "text" ? t("compose.format.colorDefault") : t("compose.format.highlightNone")) : t(`compose.format.swatch.${v}` as "compose.format.swatch.red");
          return (
            <Tooltip key={v ?? NO_COLOR}>
              <TooltipTrigger
                render={
                  <ColorSwatch
                    value={v ?? NO_COLOR}
                    label={name}
                    // the chosen one again re-applies it (a selection in mixed colors shows "none" chosen)
                    onClick={() => v === value && onPick(v)}
                    data-testid={`swatch-${kind}-${v ?? "none"}`}
                    color={v === null ? undefined : kind === "text" ? swatchText(v, dark) : swatchWash(v, dark)}
                    style={v !== null && kind === "highlight" ? { color: dark ? HIGHLIGHT_INK_DARK : HIGHLIGHT_INK } : undefined}
                    className="text-2xs font-semibold"
                  >
                    {v === null ? <span className="block h-px w-4 rotate-[-45deg] bg-muted-foreground" /> : kind === "highlight" ? "A" : null}
                  </ColorSwatch>
                }
              />
              <TooltipContent>{name}</TooltipContent>
            </Tooltip>
          );
        })}
      </ColorSwatches>
    </div>
  );
}

function ColorTool({ c, s }: { c: ComposerController; s: FormatState }) {
  const dark = isDark();
  const label = t("compose.format.color");
  return (
    <Popover onOpenChange={(open) => !open && c.focus()}>
      <Tip label={label}>
        <ToolbarButton type="button" aria-label={label} onMouseDown={keepFocus} data-testid="format-color" className={tool} render={<PopoverTrigger />}>
          <span className="relative inline-flex flex-col items-center">
            <Baseline className="size-4!" />
            <span className="-mt-[3px] block h-[3px] w-3.5 rounded-full" style={{ backgroundColor: s.color ? swatchText(s.color, dark) : "currentColor", boxShadow: s.highlight ? `0 0 0 1.5px ${swatchWash(s.highlight, dark)}` : undefined }} />
          </span>
          <ChevronDown className="size-3! text-muted-foreground" />
        </ToolbarButton>
      </Tip>
      <PopoverContent align="start" className="w-auto gap-3 p-3" finalFocus={{ current: c.dom }} data-testid="format-color-popover">
        <Swatches label={t("compose.format.colorText")} value={s.color} options={TEXT_COLORS} onPick={(v) => c.setColor(v, false)} kind="text" />
        <Swatches label={t("compose.format.colorHighlight")} value={s.highlight} options={HIGHLIGHTS} onPick={(v) => c.setHighlight(v, false)} kind="highlight" />
      </PopoverContent>
    </Popover>
  );
}

type Group = { id: string; sep?: boolean; render: (c: ComposerController, s: FormatState) => ReactNode };

const ALIGN_ICON: Record<Align, ReactNode> = { left: <TextAlignStart />, center: <TextAlignCenter />, right: <TextAlignEnd /> };

const GROUPS: Group[] = [
  {
    id: "history",
    sep: true,
    render: (c, s) => (
      <>
        <Tool label={t("compose.format.undo")} keys="mod+z" disabled={!s.canUndo} onRun={() => c.run("undo")} testId="format-undo">
          <Undo2 />
        </Tool>
        <Tool label={t("compose.format.redo")} keys="mod+shift+z" disabled={!s.canRedo} onRun={() => c.run("redo")} testId="format-redo">
          <Redo2 />
        </Tool>
      </>
    ),
  },
  {
    id: "font",
    sep: true,
    render: (c, s) => {
      const items = [
        { value: "sans" as const, label: t("compose.format.font.sans"), style: { fontFamily: "Arial, Helvetica, sans-serif" } },
        { value: "serif" as const, label: t("compose.format.font.serif"), style: { fontFamily: FONT_CSS.serif } },
        { value: "mono" as const, label: t("compose.format.font.mono"), style: { fontFamily: FONT_CSS.mono } },
      ];
      const value = s.font ?? "sans";
      return (
        <ValueMenu
          c={c}
          label={t("compose.format.font")}
          // the visible font name is part of the accessible name (WCAG 2.5.3)
          name={t("compose.format.fontValue", { font: items.find((i) => i.value === value)!.label })}
          value={value}
          items={items}
          onPick={(v) => c.setFont(v === "sans" ? null : v)}
          testId="format-font"
          trigger={<span className="w-[78px] truncate px-0.5 text-left text-xs text-foreground">{items.find((i) => i.value === value)!.label}</span>}
        />
      );
    },
  },
  {
    id: "size",
    sep: true,
    render: (c, s) => (
      <ValueMenu
        c={c}
        label={t("compose.format.size")}
        value={s.size ?? "normal"}
        items={[
          { value: "small" as const, label: t("compose.format.size.small"), className: "text-xs" },
          { value: "normal" as const, label: t("compose.format.size.normal"), className: "text-sm" },
          { value: "large" as const, label: t("compose.format.size.large"), className: "text-lg" },
          { value: "huge" as const, label: t("compose.format.size.huge"), className: "text-2xl" },
        ]}
        onPick={(v) => c.setSize(v === "normal" ? null : v)}
        testId="format-size"
        trigger={<ALargeSmall />}
      />
    ),
  },
  {
    id: "style",
    render: (c, s) => (
      <>
        <Tool label={t("compose.format.bold")} keys="mod+b" pressed={s.bold} onRun={() => c.run("bold")} testId="format-bold">
          <Bold />
        </Tool>
        <Tool label={t("compose.format.italic")} keys="mod+i" pressed={s.italic} onRun={() => c.run("italic")} testId="format-italic">
          <Italic />
        </Tool>
        <Tool label={t("compose.format.underline")} keys="mod+u" pressed={s.underline} onRun={() => c.run("underline")} testId="format-underline">
          <Underline />
        </Tool>
      </>
    ),
  },
  { id: "color", sep: true, render: (c, s) => <ColorTool c={c} s={s} /> },
  {
    id: "align",
    render: (c, s) => (
      <ValueMenu
        c={c}
        label={t("compose.format.align")}
        value={s.align}
        items={(["left", "center", "right"] as const).map((a) => ({ value: a, label: t(`compose.format.align.${a}`), icon: <span className="text-muted-foreground [&_svg]:size-4">{ALIGN_ICON[a]}</span> }))}
        onPick={(v) => c.setAlign(v)}
        testId="format-align"
        trigger={ALIGN_ICON[s.align]}
      />
    ),
  },
  {
    id: "lists",
    render: (c, s) => (
      <>
        <Tool label={t("compose.format.numbered")} keys="mod+shift+7" pressed={s.list === "ordered"} onRun={() => c.run("orderedList")} testId="format-numbered">
          <ListOrdered />
        </Tool>
        <Tool label={t("compose.format.bulleted")} keys="mod+shift+8" pressed={s.list === "bullet"} onRun={() => c.run("bulletList")} testId="format-bulleted">
          <List />
        </Tool>
      </>
    ),
  },
  {
    id: "indent",
    render: (c, s) => (
      <>
        <Tool label={t("compose.format.outdent")} keys="mod+[" disabled={!s.canOutdent} onRun={() => c.run("outdent")} testId="format-outdent">
          <IndentDecrease />
        </Tool>
        <Tool label={t("compose.format.indent")} keys="mod+]" disabled={!s.canIndent} onRun={() => c.run("indent")} testId="format-indent">
          <IndentIncrease />
        </Tool>
      </>
    ),
  },
  {
    id: "quote",
    sep: true,
    render: (c, s) => (
      <Tool label={t("compose.format.quote")} pressed={s.quote} onRun={() => c.run("quote")} testId="format-quote">
        <TextQuote />
      </Tool>
    ),
  },
  {
    id: "strike",
    sep: true,
    render: (c, s) => (
      <Tool label={t("compose.format.strike")} keys="mod+shift+x" pressed={s.strike} onRun={() => c.run("strike")} testId="format-strike">
        <Strikethrough />
      </Tool>
    ),
  },
  {
    id: "clear",
    render: (c) => (
      <Tool label={t("compose.format.clear")} keys="mod+\\" onRun={() => c.run("clear")} testId="format-clear">
        <RemoveFormatting />
      </Tool>
    ),
  },
];

const selectionGroups = [["style", "strike"], ["size"], ["lists", "quote"]].map((ids) =>
  ids.map((id) => GROUPS.find((group) => group.id === id)!),
);

function SelectionToolbar({ draftKey, tools, view }: { draftKey: string; tools: ReturnType<typeof useSelectionTools>; view: EditorView }) {
  const c = useController(draftKey);
  const s = useFormatState(c);
  if (!c || !s.editable) return null;
  const link = tools.target?.link;
  return (
    <Toolbar
      ref={tools.bar} aria-label={t("compose.format.toolbar")} aria-keyshortcuts="Alt+F10" data-testid="selection-toolbar" data-own-keys
      className="absolute z-20 flex w-max max-w-[calc(100%-0.5rem)] flex-wrap items-center justify-center-safe gap-x-1.5 gap-y-px overflow-x-auto rounded-lg surface-glass p-1 shadow-popover data-[compact]:flex-nowrap data-[compact]:gap-x-0.5 data-[compact]:[&_button]:min-w-6 data-[compact]:[&_button_svg+svg]:hidden"
      onMouseDown={keepFocus}
    >
      {selectionGroups.map((groups) => (
        <ToolbarGroup key={groups[0]!.id} className="shrink-0 gap-px">
          {groups.map((group) => <ReactFragment key={group.id}>{group.render(c, s)}</ReactFragment>)}
        </ToolbarGroup>
      ))}
      <ToolbarGroup className="shrink-0 gap-px">
        <Tool label={t(link ? "compose.link.edit" : "compose.link.button")} keys="mod+l" onRun={c.openLink} testId="selection-link">
          {link ? <Pencil /> : <Link2 />}
        </Tool>
        {link && (
          <>
            <Tool label={`${t("compose.link.open")} · ${link.href}`} onRun={() => openLink(link.href)} testId="selection-link-open"><ExternalLink /></Tool>
            <Tool label={t("compose.link.remove")} onRun={() => { if (view.editable) removeLink(view, link); c.focus(); }} testId="selection-link-remove"><Unlink /></Tool>
          </>
        )}
      </ToolbarGroup>
    </Toolbar>
  );
}

const MORE_W = 28;
/** what folds first when the composer is narrow (the least used); bold, italic, underline and lists stay longest */
const FOLD_ORDER = ["clear", "strike", "font", "quote", "indent", "size", "align", "history", "color", "lists", "style"];

/**
 * The format bar: Gmail's controls in Gmail's order, one tab stop (arrows
 * move), active states at the caret. When the composer is narrow the
 * trailing groups fold into "More formatting".
 */
export function FormatBar({ draftKey, className }: { draftKey: string; className?: string }) {
  // plan 351: the signature's editor when it has the caret
  const c = useFormatController(draftKey);
  const s = useFormatState(c);
  const ref = useRef<HTMLDivElement>(null);
  const widths = useRef<number[] | null>(null);
  /** the groups shown in the bar (the rest are under More) */
  const [shownIds, setShownIds] = useState<ReadonlySet<string> | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !c) return;
    const measure = () => {
      if (!widths.current) {
        const groups = [...el.querySelectorAll<HTMLElement>("[data-format-group]")];
        if (groups.length < GROUPS.length) return;
        // Count the gaps and separator margins between consecutive groups, including fractional pixels.
        const boxes = groups.map((group) => group.getBoundingClientRect());
        widths.current = boxes.map((box, i) => (boxes[i + 1]?.left ?? box.right) - box.left);
      }
      const w = widths.current;
      const room = el.clientWidth - 8;
      let used = w.reduce((a, b) => a + b, 0);
      const keep = new Set(GROUPS.map((g) => g.id));
      if (used > room) used += MORE_W;
      for (const id of FOLD_ORDER) {
        if (used <= room) break;
        keep.delete(id);
        used -= w[GROUPS.findIndex((g) => g.id === id)]!;
      }
      setShownIds((prev) => (prev && prev.size === keep.size && [...keep].every((id) => prev.has(id)) ? prev : keep));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [c]);

  if (!c) return <div className={cn("h-9", className)} aria-hidden />;
  const shown = shownIds ? GROUPS.filter((g) => shownIds.has(g.id)) : GROUPS;
  const folded = shownIds ? GROUPS.filter((g) => !shownIds.has(g.id)) : [];
  return (
    <div ref={ref} className={cn("min-w-0", className)}>
      <Toolbar aria-label={t("compose.format.toolbar")} disabled={!s.editable} data-testid="format-bar" className="h-9 gap-px overflow-hidden rounded-lg bg-(--format-bg) px-1 [box-shadow:var(--format-ring)]">
        {shown.map((g, i) => (
          <FormatGroup key={g.id} group={g} c={c} s={s} last={i === shown.length - 1 && folded.length === 0} />
        ))}
        {folded.length > 0 && (
          <Popover onOpenChange={(open) => !open && c.focus()}>
            <Tip label={t("compose.format.more")}>
              <ToolbarButton type="button" aria-label={t("compose.format.more")} onMouseDown={keepFocus} data-testid="format-more" className={tool} render={<PopoverTrigger />}>
                <Ellipsis />
              </ToolbarButton>
            </Tip>
            <PopoverContent align="end" className="w-auto rounded-menu p-1.5" finalFocus={{ current: c.dom }} data-testid="format-more-popover">
              <Toolbar aria-label={t("compose.format.more")} disabled={!s.editable} className="gap-px">
                {folded.map((g, i) => (
                  <FormatGroup key={g.id} group={g} c={c} s={s} last={i === folded.length - 1} />
                ))}
              </Toolbar>
            </PopoverContent>
          </Popover>
        )}
      </Toolbar>
    </div>
  );
}

function FormatGroup({ group, c, s, last }: { group: Group; c: ComposerController; s: FormatState; last: boolean }) {
  return (
    <>
      <ToolbarGroup data-format-group={group.id} className="shrink-0 gap-px">
        {group.render(c, s)}
      </ToolbarGroup>
      {group.sep && !last && <ToolbarSeparator className="mx-0.5 w-px" />}
    </>
  );
}

export default RichBody;
// plan 93: a new message made from a snippet starts with its body filled in
export { filledBody } from "./snippets";

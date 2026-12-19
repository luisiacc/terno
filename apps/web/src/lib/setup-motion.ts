import { flushSync } from "react-dom";
import { motionMs } from "~/lib/appearance";
import { motionToken } from "~/lib/flash";

/**
 * Plan 306: setup's moves, in the setup's pictures only. What moves is the picture's own rows and panes (Web Animations);
 * what a choice doesn't change is never touched. (They were view transitions, which draw the whole picture as one image
 * while they run: scaled down, it landed up to a pixel off and softer, so all of it jumped at each end: the owner.)
 * The owner's exception to the 100 ms cap, setup only: 240 ms, nothing with motion off. Kinds:
 * - `lines`: the rows slide from where they were; each uncovers its preview's new line as it grows, or closes over the one
 *   that goes (a copy of it, as React has dropped it); its avatar and subject glide where the row's shape moves them.
 * - `layout`: copies of the old panes fade over the new ones. To List, the list opens from the width it had; to Split, the
 *   old list closes to the new width and the reader slides in. The rows and the reader come in once the old are mostly gone.
 * - `pro`: the old example fades, the new one rising a little.
 */
export type SetupMove = "lines" | "layout" | "pro";

/** as --motion-setup (globals.css), which Pro's tab slides on */
const MS = 240;
/** a fade-through: the old one is gone at 45%, the new one comes from 25% (whole, two pictures of the same words doubled them) */
const OUT = { duration: MS * 0.45, easing: "linear" };
const IN = { duration: MS * 0.75, delay: MS * 0.25 };

/** what plays on each picture's own parts: a second choice meanwhile takes over from where they are. (Copies aren't in it:
 * each fades to its end and goes, whatever comes after it.) */
const running = new WeakMap<HTMLElement, { kind: SetupMove; animations: Animation[] }[]>();

const motionOn = () => motionMs() > 0 && document.documentElement.dataset.motion !== "off" && !document.documentElement.classList.contains("motion-paused");

const GHOST = "[data-setup-ghost]";
/** the picture's own parts, never a copy's */
const parts = (root: HTMLElement, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.closest(GHOST));
const opacityOf = (el: HTMLElement) => parseFloat(getComputedStyle(el).opacity || "1");

/** A still copy of something the choice takes away, laid where it was: no ids or field names to meet the original's, and no copy in it. */
function ghostOf(el: HTMLElement, box: { left: number; top: number; width: number; height: number }): HTMLElement {
  const ghost = el.cloneNode(true) as HTMLElement;
  for (const part of [ghost, ...ghost.querySelectorAll<HTMLElement>("[id], [name]")]) {
    part.removeAttribute("id");
    part.removeAttribute("name");
  }
  for (const older of ghost.querySelectorAll(GHOST)) older.remove();
  ghost.dataset.setupGhost = "";
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  Object.assign(ghost.style, { position: "absolute", margin: "0", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  return ghost;
}
/** (measured through the picture's scale: a hundredth of a px is no difference) */
const px = (n: number) => Math.round(n * 100) / 100;
const scaleOf = (scope: HTMLElement) => scope.getBoundingClientRect().width / scope.offsetWidth || 1;
/** where it is in `into`, in the picture's own px */
function boxIn(into: HTMLElement, el: HTMLElement, scale: number) {
  const [a, b] = [into.getBoundingClientRect(), el.getBoundingClientRect()];
  return { left: px((b.left - a.left) / scale), top: px((b.top - a.top) / scale), width: el.offsetWidth, height: el.offsetHeight };
}

type Play = (el: HTMLElement, frames: Keyframe[], timing?: KeyframeAnimationOptions) => void;
/** A move: what it reads before the choice; then, once the choice is in, what it plays. */
type Kind = (scope: HTMLElement) => (play: Play, add: (ghost: HTMLElement, into: HTMLElement, at?: "first") => void) => void;

const snippetOf = (row: HTMLElement) => parts(row, "[data-testid=row-snippet]")[0]?.parentElement ?? null;
const GLIDES = ["[data-row-avatar]", "[data-testid=row-subject]"];

/** The rows as drawn now, mid-move too, in the picture's own px (it's scaled). */
function readRows(scope: HTMLElement) {
  const scale = scaleOf(scope);
  const rows = parts(scope, "[data-thread-id]").map((row) => {
    const at = row.getBoundingClientRect().top;
    const inRow = (el: HTMLElement | null) => (el ? (el.getBoundingClientRect().top - at) / scale : null);
    return { row, id: row.dataset.threadId!, top: at / scale, height: row.offsetHeight, parts: GLIDES.map((s) => inRow(row.querySelector<HTMLElement>(s))) };
  });
  // the height it shows is what the next row leaves it
  return rows.map((r, i) => ({ ...r, shown: rows[i + 1] ? rows[i + 1]!.top - r.top : r.height }));
}

const lines: Kind = (scope) => {
  const scale = scaleOf(scope);
  const before = new Map(
    readRows(scope).map((r) => {
      const snippet = snippetOf(r.row);
      return [r.id, { ...r, snippet: snippet && ghostOf(snippet, boxIn(r.row, snippet, scale)), seen: snippet ? opacityOf(snippet) : 0 }];
    }),
  );
  return (play, add) => {
    for (const now of readRows(scope)) {
      const was = before.get(now.id);
      if (!was) continue;
      const { row } = now;
      const moved = px(was.top - now.top);
      if (moved) play(row, [{ translate: `0 ${moved}px` }, { translate: "0 0" }]);
      GLIDES.forEach((s, i) => {
        const [from, to] = [was.parts[i], now.parts[i]];
        if (from != null && to != null && Math.abs(from - to) > 0.1) play(row.querySelector<HTMLElement>(s)!, [{ translate: `0 ${from - to}px` }, { translate: "0 0" }]);
      });
      /** how much taller it is than it showed */
      const grown = px(now.height - was.shown);
      if (!grown) continue;
      // the selection's fill and the hairline keep to the row's foot
      for (const pseudoElement of ["::before", "::after"]) {
        const { content, bottom } = getComputedStyle(row, pseudoElement);
        if (content !== "none" && content !== "normal") play(row, [{ bottom: `${parseFloat(bottom) + grown}px` }, { bottom }], { pseudoElement });
      }
      const snippet = snippetOf(row);
      if (grown > 0) {
        if (snippet) play(snippet, [{ clipPath: `inset(0 0 ${grown}px 0)`, opacity: was.seen }, { clipPath: "inset(0)", opacity: 1 }]);
      } else if (was.snippet) {
        // the line that goes, under the ones that stay
        const kept = snippet?.offsetHeight ?? 0;
        add(was.snippet, row);
        play(was.snippet, [{ clipPath: `inset(${kept}px 0 ${Math.max(0, was.height - was.shown)}px 0)`, opacity: was.seen }, { clipPath: `inset(${kept}px 0 ${was.height - now.height}px 0)`, opacity: 0 }]);
      }
    }
  };
};

const part = (scope: HTMLElement, name: "list" | "rows" | "reader") => parts(scope, `[data-setup-morph=${name}]`)[0] ?? null;
/** how much of its right a pane opening hides (the one clip it's given) */
const hidden = (pane: HTMLElement) => parseFloat(/^inset\(\S+ ([\d.]+)px/.exec(getComputedStyle(pane).clipPath)?.[1] ?? "0");

const layout: Kind = (scope) => {
  const [list, rows, reader] = [part(scope, "list"), part(scope, "rows"), part(scope, "reader")];
  // as drawn, mid-move too: how much of the list is open, its rows and the reader partly come
  const ghost = (pane: HTMLElement | null) => pane && ghostOf(pane, boxIn(scope, pane, scaleOf(scope)));
  const old = { list: ghost(list), reader: ghost(reader), seen: reader ? opacityOf(reader) : 0, closed: list ? hidden(list) : 0, width: list?.offsetWidth ?? 0 };
  const oldRows = old.list?.querySelector<HTMLElement>("[data-setup-morph=rows]");
  if (rows && oldRows) oldRows.style.opacity = String(opacityOf(rows));
  return (play, add) => {
    const now = part(scope, "list");
    if (!now || !old.list) return;
    const [newRows, came] = [part(scope, "rows"), part(scope, "reader")];
    const wider = now.offsetWidth - (old.width - old.closed);
    // the reader that goes lies under the list as it opens; the old list over everything
    if (old.reader) {
      add(old.reader, scope, "first");
      play(old.reader, [{ opacity: old.seen }, { opacity: 0 }]);
    }
    add(old.list, scope);
    play(old.list, [{ opacity: 1 }, { opacity: 0 }], OUT);
    if (wider > 0) play(now, [{ clipPath: `inset(0 ${wider}px 0 0)` }, { clipPath: "inset(0)" }]);
    if (now.offsetWidth < old.width) play(old.list, [{ clipPath: `inset(0 ${old.closed}px 0 0)` }, { clipPath: `inset(0 ${old.width - now.offsetWidth}px 0 0)` }]);
    if (newRows) play(newRows, [{ opacity: 0 }, { opacity: 1 }], IN);
    if (came) play(came, [{ opacity: 0, translate: "32px 0" }, { opacity: 1, translate: "0 0" }], IN);
  };
};

const pro: Kind = (scope) => {
  const example = () => parts(scope, ":scope > *")[0] ?? null;
  const last = example();
  const old = last && ghostOf(last, boxIn(scope, last, scaleOf(scope)));
  const seen = last ? opacityOf(last) : 0;
  return (play, add) => {
    const now = example();
    if (!now || !old) return;
    play(now, [{ opacity: 0, translate: "0 6px" }, { opacity: 1, translate: "0 0" }], IN);
    add(old, scope);
    play(old, [{ opacity: seen }, { opacity: 0 }], OUT);
  };
};

const KINDS: Record<SetupMove, Kind> = { lines, layout, pro };

/**
 * Runs `update` (a choice, applied synchronously: the appearance's optimistic commit, or local state) as a move of
 * `scope`. Motion off, paused or reduced, or no picture in view: it runs at once.
 */
export function setupMove(scope: HTMLElement | null, kind: SetupMove, update: () => void): void {
  // a picture not shown (the narrow window's hidden panel) has nothing to move (Codex code review #5)
  if (!scope || !motionOn() || scope.checkVisibility?.() === false) return update();
  const easing = motionToken("--motion-ease-drawer") || "ease-out";
  // read before what's under way ends: it goes on from where it is. New lines leave a layout's move to finish: it plays on other things
  const play = KINDS[kind](scope);
  const last = running.get(scope) ?? [];
  const kept = last.filter((m) => kind === "lines" && m.kind !== "lines");
  for (const m of last) if (!kept.includes(m)) for (const a of m.animations) a.cancel();
  flushSync(update);
  const move = { kind, animations: [] as Animation[] };
  running.set(scope, [...kept, move]);
  const copies = new Map<HTMLElement, Animation[]>();
  play(
    (el, frames, timing) => {
      const copy = copies.get(el);
      // (a copy holds its end until it goes; the picture's own parts end as they are)
      (copy ?? move.animations).push(el.animate(frames, { id: `setup-${kind}`, duration: MS, easing, fill: copy ? "both" : "backwards", ...timing }));
    },
    (ghost, into, at) => {
      copies.set(ghost, []);
      if (at === "first") into.prepend(ghost);
      else into.append(ghost);
    },
  );
  const over = (animations: Animation[]) => Promise.allSettled(animations.map((a) => a.finished));
  for (const [ghost, animations] of copies) void over(animations).then(() => ghost.remove());
  void over(move.animations).then(() => running.set(scope, (running.get(scope) ?? []).filter((m) => m !== move)));
}

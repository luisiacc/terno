import { flushSync } from "react-dom";
import { motionMs, useAppearance } from "~/lib/appearance";
import { motionToken } from "~/lib/flash";
import { gather } from "~/lib/setup-gather";
import { boxIn, ghostOf, opacityOf, parts, px, scaleOf, type Kind } from "~/lib/setup-ghosts";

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
 * - `step` (plan 541): from one step to the next, what both have goes from its place on one to its place on the other (the
 *   mark, Continue, the app's picture), while the old words fade as a copy. The first step's parts cross the window: 400 ms.
 * - `gather` (plan 543): the Inbox's three emails that need an answer lift out of it and become "What matters"'s lines.
 * - `next`, `back` (plan 544): between two steps with the same column, each side's step slides out within its side as the
 *   new one slides in from the other (Continue: from the right; Back: from the left). What both steps have stays put: 400 ms.
 */
export type SetupMove = "lines" | "layout" | "pro" | "step" | "gather" | "next" | "back";

/** as --motion-setup (globals.css), which Pro's tab slides on */
const MS = 240;
/** a fade-through: the old one is gone at 45%, the new one comes from 25% (whole, two pictures of the same words doubled them) */
const OUT = { duration: MS * 0.45, easing: "linear" };
const IN = { duration: MS * 0.75, delay: MS * 0.25 };

/** what plays on each picture's own parts: a second choice meanwhile takes over from where they are. (Copies aren't in it:
 * each fades to its end and goes, whatever comes after it.) */
const running = new WeakMap<HTMLElement, { kind: SetupMove; animations: Animation[]; ghosts: HTMLElement[]; all: Animation[] }[]>();

const motionOn = () => motionMs() > 0 && document.documentElement.dataset.motion !== "off" && !document.documentElement.classList.contains("motion-paused");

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

const TRAVEL = { duration: 400 };
/** what travels, by name; its place is the picture's own where it has one (a panel leaves room around it) */
const gliders = (scope: HTMLElement) =>
  new Map(
    parts(scope, "[data-setup-glide]").map((el) => {
      const box = (el.querySelector("[data-setup-surface]") ?? el).getBoundingClientRect();
      return [el.dataset.setupGlide!, { el, box, own: el.getBoundingClientRect() }];
    }),
  );
/** drawn at `own`, its part at `from` lands on `to`: a picture keeps its shape, so its width says how much larger */
const onto = (own: DOMRect, from: DOMRect, to: DOMRect) => ({ transformOrigin: `${from.left - own.left}px ${from.top - own.top}px`, transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width})` });
/** the same for a copy laid at `own`, which was drawn at `drawn` times its size (caught halfway): from its corner, both ends */
const carried = (own: DOMRect, from: DOMRect, to: DOMRect, drawn: number): Keyframe[] => {
  const k = to.width / from.width;
  const [x, y] = [to.left + (own.left - from.left) * k - own.left, to.top + (own.top - from.top) * k - own.top];
  return [
    { transformOrigin: "0 0", transform: `translate(0px, 0px) scale(${drawn})` },
    { transformOrigin: "0 0", transform: `translate(${x}px, ${y}px) scale(${drawn * k})` },
  ];
};
const inPlace = ({ transformOrigin }: { transformOrigin: string }) => ({ transformOrigin, transform: "none" });

/** what comes with a side of setup: all of it but what travels there, in the largest pieces that hold nothing that does */
const arriving = (side: HTMLElement): HTMLElement[] =>
  ([...side.children] as HTMLElement[]).flatMap((el) => (el.matches("[data-setup-glide]") ? [] : el.querySelector("[data-setup-glide]") ? arriving(el) : [el]));

/**
 * A copy of a part of setup, controls and all, laid where it is in `into` (less `shift`, a slide it's caught in): nothing may
 * take it for them; scrolled as it was once it's in. `originals` are its parts in step with `copies` (an older copy inside
 * it isn't copied, so it isn't counted either: Codex, plan 544).
 */
function stillCopy(el: HTMLElement, into: HTMLElement, scope: HTMLElement, shift = 0) {
  const box = boxIn(into, el, scaleOf(scope));
  const ghost = ghostOf(el, { ...box, left: box.left - shift });
  const copies = ghost.querySelectorAll<HTMLElement>("*");
  const originals = parts(el, "*");
  const scrolled = originals.flatMap((x, i) => (x.scrollTop ? [[copies[i]!, x.scrollTop] as const] : []));
  for (const x of [ghost, ...copies]) x.removeAttribute("data-testid");
  return { ghost, copies, originals, settle: () => scrolled.forEach(([x, top]) => (x.scrollTop = top)) };
}

const step: Kind = (scope) => {
  const before = gliders(scope);
  /** a copy of a whole side of setup: as far come in as it was */
  const copy = (el: HTMLElement) => {
    const { ghost, copies, originals, settle } = stillCopy(el, scope, scope);
    const coming = new Set(arriving(el));
    originals.forEach((x, i) => coming.has(x) && (copies[i]!.style.opacity = String(opacityOf(x))));
    return { ghost, settle };
  };
  const olds = parts(scope, "[data-setup-leaves]").map((el) => {
    const { ghost, settle } = copy(el);
    // what travels isn't in what fades
    for (const part of ghost.querySelectorAll<HTMLElement>("[data-setup-glide]")) part.style.visibility = "hidden";
    return { ghost, settle, ground: el.dataset.setupLeaves === "ground", seen: opacityOf(el) };
  });
  const last = before.get("picture");
  const picture = last?.box.width ? { ...copy(last.el), drawn: last.own.width / last.el.offsetWidth } : null;
  return (play, add) => {
    const now = gliders(scope);
    // (under what travels, which passes over them; the ground, last in the document, goes under the words)
    for (const { ghost, settle, ground, seen } of olds) {
      add(ghost, scope, "first");
      settle();
      play(ghost, [{ opacity: seen }, { opacity: 0 }], ground ? TRAVEL : OUT);
    }
    for (const el of parts(scope, "[data-setup-leaves=ground]")) play(el, [{ opacity: 0 }, { opacity: 1 }], TRAVEL);
    for (const side of parts(scope, "[data-setup-leaves='']")) for (const el of arriving(side)) play(el, [{ opacity: 0 }, { opacity: 1 }], IN);
    for (const [name, { el, box, own }] of now) {
      const was = before.get(name);
      if (!was?.box.width || !box.width) continue;
      const from = onto(own, box, was.box);
      play(el, [from, inPlace(from)], TRAVEL);
      if (name !== "picture" || !picture) continue;
      // what it showed goes along with it, fading into what it shows
      add(picture.ghost, scope);
      picture.settle();
      play(picture.ghost, carried(was.own, was.box, box, picture.drawn), TRAVEL);
      play(picture.ghost, [{ opacity: 1 }, { opacity: 0 }], OUT);
    }
  };
};

/** how far a step slides, in and out (the column's words and the pane's picture alike, so they go as one; faded through, as
 * two steps' words over each other read as neither) */
const SLIDE = 112;
/** the owner wanted it slower (2026-12-23): the first step's travel's length, not the 240 ms of a choice */
const SLIDE_MS = 400;
const SLIDE_TIME = { duration: SLIDE_MS };
const SLIDE_OUT = { duration: SLIDE_MS * 0.45, easing: "linear" };
const SLIDE_IN = { duration: SLIDE_MS * 0.75, delay: SLIDE_MS * 0.25 };

/** `way` 1: Continue, the new step from the right; -1: Back, from the left. Each slides within its own side (its parent). */
const slide =
  (way: 1 | -1): Kind =>
  (scope) => {
    const olds = parts(scope, "[data-setup-slide]")
      .filter((el) => el.offsetWidth > 0 && el.parentElement)
      .map((el) => {
        const side = el.parentElement!;
        // whatever else plays in it (the first step's travel, "What matters"'s gather) is at its end: a copy can't carry it on
        // (Codex, plan 544)
        for (const a of el.getAnimations?.({ subtree: true }) ?? []) if (a.id.startsWith("setup-") && a.id !== "setup-next" && a.id !== "setup-back") a.finish();
        // caught mid-slide (pressed twice), it goes on from where it is: laid where it was before the slide, and moved from there
        const { translate } = getComputedStyle(el);
        const shift = translate && translate !== "none" ? parseFloat(translate) || 0 : 0;
        return { side, seen: opacityOf(el), at: `${shift}px 0`, ...stillCopy(el, side, scope, shift) };
      });
    return (play, add) => {
      const sides = new Set<HTMLElement>();
      for (const { side, seen, at, ghost, settle } of olds) {
        if (!side.isConnected) continue;
        sides.add(side);
        add(ghost, side);
        ghost.style.pointerEvents = "none";
        settle();
        play(ghost, [{ translate: at }, { translate: `${-way * SLIDE}px 0` }], SLIDE_TIME);
        play(ghost, [{ opacity: seen }, { opacity: 0 }], SLIDE_OUT);
      }
      for (const el of parts(scope, "[data-setup-slide]")) {
        if (!el.offsetWidth || !el.parentElement) continue;
        sides.add(el.parentElement);
        play(el, [{ translate: `${way * SLIDE}px 0` }, { translate: "0 0" }], SLIDE_TIME);
        play(el, [{ opacity: 0 }, { opacity: 1 }], SLIDE_IN);
      }
      // each side shows only its own while they cross (the mark and Continue, which stay, are inside it)
      for (const side of sides) play(side, [{ clipPath: "inset(0)" }, { clipPath: "inset(0)" }], SLIDE_TIME);
    };
  };

const KINDS: Record<SetupMove, Kind> = { lines, layout, pro, step, gather, next: slide(1), back: slide(-1) };

/**
 * Runs `update` (a choice, applied synchronously: the appearance's optimistic commit, or local state) as a move of
 * `scope`. Motion off, paused or reduced, or no picture in view: it runs at once. Answers whether it played, to its end.
 */
export function setupMove(scope: HTMLElement | null, kind: SetupMove, update: () => void): Promise<boolean> {
  // a picture not shown (the narrow window's hidden panel) has nothing to move (Codex code review #5)
  if (!scope || !motionOn() || scope.checkVisibility?.() === false) {
    update();
    return Promise.resolve(false);
  }
  const easing = motionToken("--motion-ease-drawer") || "ease-out";
  // read before what's under way ends: it goes on from where it is. New lines leave a layout's move to finish: it plays on other things
  const play = KINDS[kind](scope);
  const last = running.get(scope) ?? [];
  const kept = last.filter((m) => kind === "lines" && m.kind !== "lines");
  for (const m of last) {
    if (kept.includes(m)) continue;
    for (const a of m.animations) a.cancel();
    // a side of setup that was fading is where it's going now
    if (kind === "step") for (const ghost of m.ghosts) ghost.remove();
  }
  flushSync(update);
  // the copies of a move taken over fade on to their end, still this scope's: motion off or a resize ends them too (Codex, plan 544)
  const takenOver = last.filter((m) => !kept.includes(m));
  const fading = takenOver.flatMap((m) => m.all.filter((a) => !m.animations.includes(a) && a.playState !== "finished"));
  const move = { kind, animations: [] as Animation[], ghosts: takenOver.flatMap((m) => m.ghosts.filter((g) => g.isConnected)), all: fading };
  running.set(scope, [...kept, move]);
  const copies = new Map<HTMLElement, Animation[]>();
  play(
    (el, frames, timing) => {
      const copy = copies.get(el);
      // (a copy holds its end until it goes; the picture's own parts end as they are)
      const animation = el.animate(frames, { id: `setup-${kind}`, duration: MS, easing, fill: copy ? "both" : "backwards", ...timing });
      (copy ?? move.animations).push(animation);
      move.all.push(animation);
    },
    (ghost, into, at) => {
      copies.set(ghost, []);
      move.ghosts.push(ghost);
      if (at === "first") into.prepend(ghost);
      else into.append(ghost);
    },
  );
  // where things go was measured: a window resized meanwhile, or motion turned off, has it all at its end (Codex, plan 543)
  const end = () => void finishMoves(scope);
  const unwatch = useAppearance.subscribe(() => motionOn() || end());
  window.addEventListener("resize", end);
  const over = (animations: Animation[]) => Promise.allSettled(animations.map((a) => a.finished));
  for (const [ghost, animations] of copies) void over(animations).then(() => ghost.remove());
  void over(move.all).then(() => {
    unwatch();
    window.removeEventListener("resize", end);
  });
  return over(move.animations).then((ends) => {
    running.set(scope, (running.get(scope) ?? []).filter((m) => m !== move));
    return ends.every((e) => e.status === "fulfilled");
  });
}

/** Whatever plays on `scope` is at its end now. Answers whether anything was. */
export function finishMoves(scope: HTMLElement | null): boolean {
  const moves = (scope && running.get(scope)) || [];
  for (const m of moves) for (const a of m.all) a.finish();
  return moves.length > 0;
}

/**
 * Row and sidebar effects that must survive virtualization with zero React
 * renders: one injected <style> whose rules are keyed by data-thread-id (a
 * row that scrolls back into view picks its rule up again). Ids are integers,
 * never text from mail.
 */
import { motionMs } from "~/lib/appearance";

const rules = new Map<string, string>();
let sheet: HTMLStyleElement | null = null;

function render() {
  if (!sheet) {
    sheet = document.createElement("style");
    sheet.id = "terno-flash";
    document.head.appendChild(sheet);
  }
  sheet.textContent = [...rules.values()].join("\n");
}

export const rowSelector = (ids: readonly number[], suffix = "") => ids.map((id) => `[data-thread-id="${Math.trunc(id)}"]${suffix}`).join(",");

export function setRule(key: string, css: string | null): void {
  if (css === null) rules.delete(key);
  else rules.set(key, css);
  render();
}

/** The rows being dragged stay in place at half opacity. */
export function dimRows(ids: readonly number[] | null): void {
  setRule("dim", ids?.length ? `${rowSelector(ids)}{opacity:.5}` : null);
}

let seq = 0;
/** Plays a keyed effect for `ms` (+ a little), then drops its rule. Skipped when motion is off. */
function play(css: string, ms: number): void {
  if (motionMs() === 0) return;
  const key = `fx:${++seq}`;
  setRule(key, css);
  setTimeout(() => setRule(key, null), ms + 60);
}

/** After a drop: rows flash, the category's count bumps (plan 310: the dot's moment is its pill, lib/filed-pill). */
export function flashDrop(ids: readonly number[], categoryId: number): void {
  const id = Math.trunc(categoryId);
  play(
    [
      `${rowSelector(ids)}{animation:drop-flash var(--motion-slow) var(--motion-ease)}`,
      `[data-drop-target="${id}"] [data-slot=nav-count]{animation:count-bump var(--motion-slow) var(--motion-ease)}`,
    ].join("\n"),
    Math.min(motionMs() * 1.33, 100),
  );
}

/** Plan 127: a drop on a folder whose rows stay on screen: they flash; there's no dot to pop. */
export function flashRows(ids: readonly number[]): void {
  if (ids.length) play(`${rowSelector(ids)}{animation:drop-flash var(--motion-slow) var(--motion-ease)}`, Math.min(motionMs() * 1.33, 100));
}

/** How long a message the reader was sent to stays marked: two slow breaths of its ring (the owner, 2026-11-19). */
export const LOCATE_MS = 2000;
let locateTimer: ReturnType<typeof setTimeout> | null = null;
let locateFrame = 0;

/**
 * A message the reader was sent to (a follow-up's "Your message", a summary's or Ask's source, a link to a message): its
 * ring (globals.css) shows for LOCATE_MS, wherever the message already was on screen. Keyed by id, so it holds however
 * the article renders meanwhile. With motion off the ring holds still for as long, then goes.
 */
export function locateMessage(messageId: number): void {
  const on = () => {
    setRule("locate", `[data-reader-scroller] article[data-message-id="${Math.trunc(messageId)}"]::after{content:"";animation-duration:${LOCATE_MS / 2}ms}`);
    locateTimer = setTimeout(() => {
      locateTimer = null;
      setRule("locate", null);
    }, LOCATE_MS + 60);
  };
  cancelAnimationFrame(locateFrame);
  if (locateTimer === null) return on();
  // marked already: its ring goes and comes back a frame later, so its breaths start over
  clearTimeout(locateTimer);
  locateTimer = null;
  setRule("locate", null);
  locateFrame = requestAnimationFrame(() => (locateFrame = requestAnimationFrame(on)));
}

/** Where rows reflow: the mail list's listbox, or What matters' feed (plan 271), whichever is drawn. */
export type RowsAt = "list" | "feed";
const ROWS: Record<RowsAt, string> = { list: "[role=listbox]", feed: "[data-feed-rows]" };
const reflowTimers = new Map<RowsAt, ReturnType<typeof setTimeout>>();

/** The rows slide to their places for this window (a removal's, plan 195: an arrival's too; plan 271: the feed's). */
export function armReflow(at: RowsAt = "list"): void {
  const ms = motionNow();
  const list = document.querySelector<HTMLElement>(ROWS[at]);
  if (!list || ms === 0) return;
  // (plan 352: a slide still running settles with this window, on its curve: the two never pull a row past its place)
  if (at === "list") settleSlides(list, Math.min(Math.round(ms * 1.33), 100));
  list.dataset.reflow = "";
  clearTimeout(reflowTimers.get(at));
  reflowTimers.set(at, setTimeout(() => delete list.dataset.reflow, Math.min(ms * 1.33, 100) + 60));
}

/** Plan 271: a window armed for nothing ends before it shows (the slide, and any arrival in it). */
export function stopReflow(at: RowsAt = "list"): void {
  const list = document.querySelector<HTMLElement>(ROWS[at]);
  clearTimeout(reflowTimers.get(at));
  reflowTimers.delete(at);
  if (!list) return;
  delete list.dataset.reflow;
  for (const a of list.getAnimations({ subtree: true })) if (a.id === "arrive") a.cancel();
}

/** Plan 271: inside rows' reflow window (an act's moment): what comes and goes there moves; a scroll's mounts never do. */
export const reflowing = (rows: Element | null): boolean => rows?.hasAttribute("data-reflow") === true && motionNow() > 0;

/**
 * A row (or anything drawn among rows) that's leaving fades out where it was, as a copy laid beside it: nothing of the app's
 * reaches it (no ids, keys, names, pointer or focus), so nothing finds it as the row while it fades. `inFlow`: it isn't
 * placed by its own style, so its copy is, in a parent that's positioned.
 */
export function leaveCopy(row: HTMLElement, { inFlow = false } = {}): void {
  const ms = motionNow();
  if (ms === 0 || !row.parentElement) return;
  // where it's painted now, not where its style says it's going: a row still sliding from the last act (Codex critique #6)
  const painted = getComputedStyle(row);
  const copy = row.cloneNode(true) as HTMLElement;
  for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("[data-thread-id], [data-row-id], [data-index], [data-testid], [id]")]) {
    for (const name of ["data-thread-id", "data-row-id", "data-index", "data-testid", "id"]) el.removeAttribute(name);
  }
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  copy.style.pointerEvents = "none";
  copy.style.transition = "none";
  copy.style.transform = painted.transform;
  copy.style.translate = painted.translate;
  // (a row caught mid-reveal, plan 352: what its clip hid stays hidden)
  copy.style.clipPath = painted.clipPath;
  if (inFlow) Object.assign(copy.style, { position: "absolute", margin: "0", left: `${row.offsetLeft}px`, top: `${row.offsetTop}px`, width: `${row.offsetWidth}px`, height: `${row.offsetHeight}px` });
  row.parentElement.appendChild(copy);
  const fade = copy.animate([{ opacity: Number.isNaN(parseFloat(painted.opacity)) ? 1 : parseFloat(painted.opacity) }, { opacity: 0 }], { duration: Math.round(ms * 0.66), easing: "ease-out", fill: "forwards" });
  fade.onfinish = fade.oncancel = () => copy.remove();
}

/**
 * Rows are leaving the list (archive, trash, a move out of the category view): the ones leaving fade
 * out as detached copies while the rest slide up. data-reflow enables the
 * slide on the listbox only for this window, so navigation never animates.
 */
export function reflowRemoval(ids: readonly number[]): void {
  const ms = motionNow();
  const list = document.querySelector<HTMLElement>("[role=listbox]");
  // nothing leaving (the filter kept the only target, the open thread): no rule to build, nothing to slide
  if (!list || ms === 0 || ids.length === 0) return;
  for (const row of list.querySelectorAll<HTMLElement>(rowSelector(ids))) leaveCopy(row);
  armReflow();
}

/**
 * The motion setting as it is now: 0 when it's off, reduced by the OS, or paused for the frames a language switch
 * re-mounts the app (`motion-paused`: CSS stops there, and script animations must too).
 */
export function motionNow(): number {
  if (typeof document !== "undefined" && document.documentElement.classList.contains("motion-paused")) return 0;
  return motionMs();
}

/** A motion token's value (WAAPI can't read a var()): the curves have one source, globals.css */
export const motionToken = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * Plans 195–198: the one arrival. From 4 px below and transparent to settled, at --motion-slow on the motion ease (the
 * spring's small settle where a rare moment allows it). `translate` composes with a row's own transform. Nothing when
 * motion is off. In place of what was just there (`inPlace`: a sent card where its composer was, another category's
 * rows, the empty state where the last row was), it settles without the fade: a transparent first frame between the two
 * reads as a flash. Only what enters empty space fades in (new mail's row, the rows below sliding to make room).
 */
export function arrive(el: Element | null, { spring = false, inPlace = false }: { spring?: boolean; inPlace?: boolean } = {}): void {
  const ms = motionNow();
  if (!el || ms === 0) return;
  for (const a of el.getAnimations()) if (a.id === "arrive") a.cancel();
  const frames = inPlace ? [{ translate: "0 4px" }, { translate: "0 0" }] : [{ opacity: 0, translate: "0 4px" }, { opacity: 1, translate: "0 0" }];
  el.animate(frames, { id: "arrive", duration: Math.min(Math.round(ms * 1.33), 100), easing: motionToken(spring ? "--motion-ease-spring" : "--motion-ease") || "ease-out" });
}

/** Plan 195: rows that just arrived at the list's top (the others slide down: armReflow, before the commit). */
export function arriveRows(ids: readonly number[]): void {
  const list = document.querySelector<HTMLElement>("[role=listbox]");
  if (!list) return;
  for (const row of list.querySelectorAll<HTMLElement>(rowSelector(ids))) arrive(row);
}

/**
 * Plan 352: how long new mail takes to slide in. The owner's exception to the 100 ms cap (as setup's, plan 306): a row's
 * slide can't be seen in 100 ms. It follows the setting (175 / 263 / 300 ms at 50 / 75 / 100), none when motion is off.
 */
export const SLIDE_IN_MAX = 300;
export const slideInMs = (ms = motionNow()): number => (ms === 0 ? 0 : Math.min(SLIDE_IN_MAX, Math.round(ms * 3.5)));
/** (one id for the slide's animations: a second arrival cancels the first's where it's painted) */
export const SLIDE_IN = "slide-in";
/** New rows are seen by this much of the slide (nothing appears from nothing) */
const FADE_UNTIL = 0.6;

/**
 * Plan 352: one row's slide. It's laid out at `top` (`height` tall) and starts `from` px off it, as painted before the
 * commit; it slides to 0. A row at or under `line` (where the new mail starts) is clipped above the line: the new rows come
 * down as one block revealed from the line as the gap opens, never drawn over what stands above it (and a row caught
 * mid-reveal by another arrival carries on from the same clip). A row that `fade`s goes from that opacity to 1 over the
 * first 60 %. Keyframes sit where the clip starts and stops: with linear steps between them on the animation's one curve,
 * the clip follows the line exactly. Null: nothing to move.
 */
export function slideFrames({ top, height, from, line, fade }: { top: number; height: number; from: number; line: number; fade?: number }): Keyframe[] | null {
  if (Math.abs(from) < 0.5 && fade === undefined) return null;
  // (rows above the line, Pinned and Reminders, are never clipped)
  const clipped = top >= line - 0.5;
  // how much of the row stands above the line at p (painted at top + from × (1 − p)), between none and all of it
  const clip = (p: number) => Math.min(height, Math.max(0, line - top - from * (1 - p)));
  const at = new Set([0, 1]);
  if (clipped && from !== 0) {
    // where it crosses none and all of the row
    for (const edge of [0, height]) {
      const p = 1 - (line - top - edge) / from;
      if (p > 0 && p < 1) at.add(p);
    }
  }
  if (fade !== undefined) at.add(FADE_UNTIL);
  const offsets = [...at].sort((a, b) => a - b);
  // every keyframe names the same properties: the clip on all of them when any clips
  const clips = clipped && offsets.some((p) => clip(p) > 0);
  return offsets.map((p): Keyframe => ({
    offset: p,
    translate: `0 ${round(from * (1 - p))}px`,
    ...(clips ? { clipPath: `inset(${round(clip(p))}px 0 0 0)` } : {}),
    ...(fade !== undefined ? { opacity: round(fade + (1 - fade) * Math.min(1, p / FADE_UNTIL)) } : {}),
  }));
}
const round = (n: number) => Math.round(n * 100) / 100;
/** a computed `translate`'s vertical part ("none", "0px -40px") */
const translateY = (t: string) => (t === "none" ? 0 : parseFloat(t.split(" ")[1] ?? "0") || 0);

const listRows = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>("[data-thread-id]")];
/** where each row was painted, where it was laid out (without a slide still running), and how seen it was */
let held: { list: HTMLElement; rows: Map<string, { top: number; layout: number; opacity: number }> } | null = null;

/** Plan 352: before the commit that brings new mail: where every row on screen is (a slide still running, mid-way). */
export function holdRows(): void {
  const list = document.querySelector<HTMLElement>("[role=listbox]");
  held = null;
  if (!list || slideInMs() === 0) return;
  const rows = new Map<string, { top: number; layout: number; opacity: number }>();
  for (const row of listRows(list)) {
    const top = row.getBoundingClientRect().top;
    const sliding = row.getAnimations().some((a) => a.id === SLIDE_IN) ? getComputedStyle(row) : null;
    const opacity = sliding ? parseFloat(sliding.opacity) : 1;
    rows.set(row.dataset.threadId!, { top, layout: top - (sliding ? translateY(sliding.translate) : 0), opacity: Number.isNaN(opacity) ? 1 : opacity });
  }
  held = { list, rows };
}

/**
 * Plan 352: after it: the new rows (`ids`) come down from the top of their place as the rows below slide down to make
 * room: one curve, one duration, one start frame. Every row drawn before moves from where it was painted (a slide still
 * running is cancelled there, its reveal and fade carried on: a second arrival continues the first). Only when the commit
 * moved the rows below by the new rows' height and nothing else: a heading that came or went, a row that left or came
 * back meanwhile, or a removal's slide still running, and the rows just take their places (a slide would invent where
 * they were).
 */
export function slideIn(ids: readonly number[]): void {
  const before = held;
  held = null;
  const ms = slideInMs();
  const list = document.querySelector<HTMLElement>("[role=listbox]");
  if (!list || !before || before.list !== list || ms === 0 || list.hasAttribute("data-reflow")) return;
  const rows = listRows(list);
  for (const row of rows) for (const a of row.getAnimations()) if (a.id === SLIDE_IN) a.cancel();
  const fresh = new Set(ids.map(String));
  const laid = rows.map((row) => ({ row, id: row.dataset.threadId!, top: row.getBoundingClientRect().top, height: row.offsetHeight }));
  const news = laid.filter((r) => fresh.has(r.id));
  if (!news.length) return;
  const line = Math.min(...news.map((r) => r.top));
  const shift = news.reduce((n, r) => n + r.height, 0);
  const moved = laid.filter((r) => !fresh.has(r.id) && before.rows.has(r.id));
  if (moved.some((r) => Math.abs(r.top - before.rows.get(r.id)!.layout - (r.top >= line ? shift : 0)) > 1)) return;
  // the new rows come down with the row under them, edge to edge (a slide still running: from where that row is painted)
  const under = moved.filter((r) => r.top >= line).sort((a, b) => a.top - b.top)[0];
  const lead = under ? before.rows.get(under.id)!.top - under.top : -shift;
  const easing = motionToken("--motion-ease-drawer") || "ease-out";
  for (const r of laid) {
    const was = before.rows.get(r.id);
    const fades = fresh.has(r.id);
    // (a row the commit only mounted, at the range's far edge: off screen, and where it was is unknown)
    if (!fades && !was) continue;
    const frames = slideFrames({ top: r.top, height: r.height, from: fades ? lead : was!.top - r.top, line, fade: fades ? 0 : was!.opacity < 1 ? was!.opacity : undefined });
    if (frames) r.row.animate(frames, { id: SLIDE_IN, duration: ms, easing });
  }
  // scrolled meanwhile, rows mount at their places: the slide ends there (a row still on its way would leave a gap)
  stopSettling?.();
  const settle = () => {
    stopSettling?.();
    for (const row of listRows(list)) for (const a of row.getAnimations()) if (a.id === SLIDE_IN) a.finish();
  };
  const timer = setTimeout(() => stopSettling?.(), ms + 60);
  list.addEventListener("scroll", settle, { passive: true });
  stopSettling = () => {
    stopSettling = null;
    clearTimeout(timer);
    list.removeEventListener("scroll", settle);
  };
}
let stopSettling: (() => void) | null = null;

/** Plan 352: a slide still running goes to rest over `ms` from where it's painted (its place, clip and fade), on the motion ease. */
function settleSlides(list: HTMLElement, ms: number): void {
  const easing = motionToken("--motion-ease") || "ease-out";
  for (const row of listRows(list)) {
    const slide = row.getAnimations().find((a) => a.id === SLIDE_IN);
    if (!slide) continue;
    const painted = getComputedStyle(row);
    const from = { translate: painted.translate === "none" ? "0 0" : painted.translate, clipPath: painted.clipPath === "none" ? "inset(0px 0 0 0)" : painted.clipPath, opacity: painted.opacity || "1" };
    slide.cancel();
    row.animate([from, { translate: "0 0", clipPath: "inset(0px 0 0 0)", opacity: "1" }], { id: SLIDE_IN, duration: ms, easing });
  }
}

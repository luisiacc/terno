import { flushSync } from "react-dom";
import { motionMs } from "~/lib/appearance";

/**
 * Plan 306: setup's moves, element-scoped view transitions on the setup's pictures. Never a document transition: the app
 * behind the dialog, the dialog itself and plan 251's morphs are out of it, and the picture's names can't meet the app's.
 * The owner's exception to the 100 ms cap, setup only: `--motion-setup` (240 ms, none with motion off), its CSS in
 * globals.css. Kinds:
 * - `lines`: each row is its own group, cropped at the top left, so it grows or closes over its preview's line while the
 *   rows below slide (the lines it keeps are the same pixels in both pictures, so they hold still); its avatar (centred on
 *   the row) and its subject (4 px lower with no preview) glide as one picture each, as two would ghost. All of them nest
 *   in the rows' own group, which clips them to the list as the list does (Codex code review #6, #7).
 * - `layout`: the list pane widens or narrows (cropped), its rows fading through (the old shape goes before the new one
 *   comes: two shapes of the same rows cross-fading doubled every word). Coming back, the reader slides in; leaving, it has no
 *   part of its own: the list widens over it. (Named while it left, Chromium dropped the whole move, the first time always:
 *   "Prepaint layout check failed", and the picture jumped.)
 * - `pro`: the example cross-fades, the new one rising a little.
 */
export type SetupMove = "lines" | "layout" | "pro";

interface Scoped {
  finished: Promise<void>;
  skipTransition: () => void;
}
type Scope = HTMLElement & { startViewTransition?: (update: () => void) => Scoped };

/** the move running in each scope: a second choice meanwhile ends it where it lands, then moves from there */
const running = new WeakMap<HTMLElement, Scoped>();

const motionOn = () => motionMs() > 0 && document.documentElement.dataset.motion !== "off" && !document.documentElement.classList.contains("motion-paused");

const LAYOUT_CLASS: Record<string, string> = { list: "setup-crop", rows: "setup-crop setup-through", reader: "setup-side" };

/** one thing a move names: the element, its name and class, and the group it nests in (none: the scope's) */
type Target = [el: HTMLElement, name: string, cls: string, group?: string];

/** What each kind names inside its scope, before its change and after it. */
function targets(scope: HTMLElement, kind: SetupMove, side: "before" | "after"): Target[] {
  if (kind === "lines") {
    const rows = scope.querySelector<HTMLElement>("[data-setup-morph=rows]");
    const nest = rows ? "setup-rows" : undefined;
    const each = [...scope.querySelectorAll<HTMLElement>("[data-thread-id]")].flatMap((row): Target[] => {
      const id = row.dataset.threadId;
      const avatar = row.querySelector<HTMLElement>("[data-row-avatar]");
      const subject = row.querySelector<HTMLElement>("[data-testid=row-subject]");
      return [[row, `setup-row-${id}`, "setup-crop", nest], ...(avatar ? [[avatar, `setup-avatar-${id}`, "setup-glide", nest] as Target] : []), ...(subject ? [[subject, `setup-subject-${id}`, "setup-glide", nest] as Target] : [])];
    });
    return rows ? [[rows, "setup-rows", "setup-clip"], ...each] : each;
  }
  if (kind === "layout") return [...scope.querySelectorAll<HTMLElement>(side === "before" ? "[data-setup-morph]:not([data-setup-morph=reader])" : "[data-setup-morph]")].map((el): Target => [el, `setup-${el.dataset.setupMorph}`, LAYOUT_CLASS[el.dataset.setupMorph!] ?? "setup-crop"]);
  return [];
}

const PROPS = ["view-transition-name", "view-transition-class", "view-transition-group"] as const;

/**
 * Runs `update` (a choice, applied synchronously: the appearance's optimistic commit, or local state) as a move of
 * `scope`. Motion off, paused or reduced, no scope, or no element-scoped transitions: it runs at once.
 */
export function setupMove(scope: HTMLElement | null, kind: SetupMove, update: () => void): void {
  const el = scope as Scope | null;
  // a picture not shown (the narrow window's hidden panel) has nothing to move (Codex code review #5)
  if (!el || !motionOn() || typeof el.startViewTransition !== "function" || el.checkVisibility?.() === false) return update();
  running.get(el)?.skipTransition();
  const name = (side: "before" | "after") => {
    for (const [target, n, c, group] of targets(el, kind, side)) {
      target.style.setProperty("view-transition-name", n);
      target.style.setProperty("view-transition-class", c);
      if (group) target.style.setProperty("view-transition-group", group);
    }
  };
  // every setup name in the scope, whichever move set it: a move cut short leaves its names to the one after it
  const clear = () => {
    for (const target of el.querySelectorAll<HTMLElement>("[style*=view-transition-name]")) for (const p of PROPS) target.style.removeProperty(p);
  };
  clear();
  name("before");
  el.dataset.setupMove = kind;
  let move: Scoped;
  try {
    move = el.startViewTransition(() => {
      // a move cut short still runs its update (the choice stands), but the names are the newer move's by then
      // (Codex code review #2): only the latest touches them
      const latest = running.get(el) === move;
      if (latest) clear();
      flushSync(update);
      // what the change drew anew (the reader coming back) is named on its side too
      if (latest) name("after");
    });
  } catch {
    clear();
    delete el.dataset.setupMove;
    return update();
  }
  running.set(el, move);
  // skipped before its first picture (a second choice at once): expected, not an error to report (Codex code review #5)
  (move as Scoped & { ready?: Promise<void> }).ready?.catch(() => {});
  void move.finished
    .catch(() => {})
    .finally(() => {
      // a newer move in this scope keeps its names and its marker
      if (running.get(el) !== move) return;
      clear();
      running.delete(el);
      delete el.dataset.setupMove;
    });
}

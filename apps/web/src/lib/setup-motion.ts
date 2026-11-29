import { flushSync } from "react-dom";
import { motionMs } from "~/lib/appearance";

/**
 * Plan 306: setup's moves, element-scoped view transitions on the setup's pictures. Never a document transition: the app
 * behind the dialog, the dialog itself and plan 251's morphs are out of it, and the picture's names can't meet the app's.
 * The owner's exception to the 100 ms cap, setup only: `--motion-setup` (240 ms, none with motion off), its CSS in
 * globals.css. Kinds:
 * - `lines`: each row is its own group, cropped at the top left, so it grows or closes over its preview's line while the
 *   rows below slide (the lines it keeps are the same pixels in both pictures, so they hold still); its avatar, centred
 *   on the row, glides as one picture (two would ghost).
 * - `layout`: the list pane widens or narrows (cropped), its rows fading through (the old shape goes before the new one
 *   comes: two shapes of the same rows cross-fading doubled every word), and the reader slides out or in.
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

/** What each kind names inside its scope: [element, name, class]. */
function targets(scope: HTMLElement, kind: SetupMove): [HTMLElement, string, string][] {
  if (kind === "lines")
    return [...scope.querySelectorAll<HTMLElement>("[data-thread-id]")].flatMap((row): [HTMLElement, string, string][] => {
      const avatar = row.querySelector<HTMLElement>("[data-row-avatar]");
      return [[row, `setup-row-${row.dataset.threadId}`, "setup-crop"], ...(avatar ? [[avatar, `setup-avatar-${row.dataset.threadId}`, "setup-glide"] as [HTMLElement, string, string]] : [])];
    });
  if (kind === "layout") return [...scope.querySelectorAll<HTMLElement>("[data-setup-morph]")].map((el) => [el, `setup-${el.dataset.setupMorph}`, LAYOUT_CLASS[el.dataset.setupMorph!] ?? "setup-crop"]);
  return [];
}

/**
 * Runs `update` (a choice, applied synchronously: the appearance's optimistic commit, or local state) as a move of
 * `scope`. Motion off, paused or reduced, no scope, or no element-scoped transitions: it runs at once.
 */
export function setupMove(scope: HTMLElement | null, kind: SetupMove, update: () => void): void {
  const el = scope as Scope | null;
  if (!el || !motionOn() || typeof el.startViewTransition !== "function") return update();
  running.get(el)?.skipTransition();
  const name = () => {
    for (const [target, n, c] of targets(el, kind)) {
      target.style.setProperty("view-transition-name", n);
      target.style.setProperty("view-transition-class", c);
    }
  };
  // every setup name in the scope, whichever move set it: a move cut short leaves its names to the one after it
  const clear = () => {
    for (const target of el.querySelectorAll<HTMLElement>("[style*=view-transition-name]")) {
      target.style.removeProperty("view-transition-name");
      target.style.removeProperty("view-transition-class");
    }
  };
  clear();
  name();
  el.dataset.setupMove = kind;
  let move: Scoped;
  try {
    move = el.startViewTransition(() => {
      clear();
      flushSync(update);
      // what the change drew anew (the reader coming back) is named on its side too
      name();
    });
  } catch {
    clear();
    delete el.dataset.setupMove;
    return update();
  }
  running.set(el, move);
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

/** What setup's moves are made of (lib/setup-motion.ts): copies laid where things were, and measures through the picture's scale. */

export const GHOST = "[data-setup-ghost]";
/** the picture's own parts, never a copy's */
export const parts = (root: HTMLElement, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.closest(GHOST));
export const opacityOf = (el: HTMLElement) => parseFloat(getComputedStyle(el).opacity || "1");

/** A still copy of something the choice takes away, laid where it was: no ids or field names to meet the original's, and no copy in it. */
export function ghostOf(el: HTMLElement, box: { left: number; top: number; width: number; height: number }): HTMLElement {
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
export const px = (n: number) => Math.round(n * 100) / 100;
export const scaleOf = (scope: HTMLElement) => scope.getBoundingClientRect().width / scope.offsetWidth || 1;
/** where it is in `into`, in the picture's own px */
export function boxIn(into: HTMLElement, el: HTMLElement, scale: number) {
  const [a, b] = [into.getBoundingClientRect(), el.getBoundingClientRect()];
  return { left: px((b.left - a.left) / scale), top: px((b.top - a.top) / scale), width: el.offsetWidth, height: el.offsetHeight };
}

export type Play = (el: HTMLElement, frames: Keyframe[], timing?: KeyframeAnimationOptions) => void;
/** A move: what it reads before the choice; then, once the choice is in, what it plays. */
export type Kind = (scope: HTMLElement) => (play: Play, add: (ghost: HTMLElement, into: HTMLElement, at?: "first") => void) => void;

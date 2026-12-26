import { FLOAT_INSET } from "@terno/ui/lib/float-inset";
import { create } from "zustand";

/**
 * Plan 573: the room List's selection bar takes at the foot of the list while it's up (its height and --float-inset on
 * each side of it; 0: it isn't). Only the bar writes it. The list pads its scroll end by it, and what else stands at the
 * foot (a toast, a pinned draft or answer) stands on it.
 */
export const useSelectionDock = create<{ inset: number }>(() => ({ inset: 0 }));

/** How far the bar lifts what stands on it: its height and the gap above it. */
export const dockLift = (inset: number): number => Math.max(0, inset - FLOAT_INSET);

/** What a toast takes of the list's foot, with the bar under it: List's rows end above both. */
export const toastFoot = (toast: number, bar: number): number => (toast > 0 ? toast + dockLift(bar) : 0);

/** The bar in this pane, for what must stand clear of it. */
export const selectionDockIn = (pane: Element | null | undefined): HTMLElement | null => pane?.querySelector<HTMLElement>("[data-selection-dock]") ?? null;

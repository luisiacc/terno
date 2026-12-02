import { t } from "@terno/i18n";
import { create } from "zustand";
import { getApp } from "~/state/app";
import { snack } from "./snack";
import { TIPS, tipKey, type TipId } from "./tip-ids";

export { TIPS, tipKey, type TipId };

/**
 * Plan 113: education tips, each shown once per install beside the thing it teaches (components/tip.tsx draws them).
 * A new tip is an id here, an `offerTip` (or `tipMoment`) where the moment happens, and a component built on `Tip` or
 * `InlineTip`. Plan 333: they follow one set of rules: the Tips setting, at most one a day (`admit`, at display), a moment
 * counted before it's offered, and retired once the feature is used another way.
 */

/** when the last tip or key hint opened (ms), in every window: the day's one */
const LAST_KEY = "terno:tips-last";
/** how often each tip's moment has come: { [id]: count } */
const MOMENTS_KEY = "terno:tips-moments";
export const TIP_GAP_MS = 24 * 60 * 60 * 1000;

/**
 * The one tip waiting for its stage (never two at once), and what it points at (the tip's own meaning: a category id…).
 * The newest offer wins: a moment that passed before its tip could show isn't pointed at later.
 */
export const useTips = create<{ pending: { id: TipId; target: number } | null }>(() => ({ pending: null }));

/** Plan 333: Settings → General → Tips (on until turned off; unknown while settings load, so nothing yet). */
export const tipsOn = (): boolean => {
  const settings = getApp().settings;
  return settings != null && settings.tips !== false;
};

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // storage refused: a hint may show again, which is harmless
  }
}

export function tipShown(id: TipId): boolean {
  try {
    return localStorage.getItem(tipKey(id)) === "shown";
  } catch {
    return true;
  }
}

/** Nothing opened in the last day (another window's counts: storage is shared). */
export function dayFree(now = Date.now()): boolean {
  const last = Number(read(LAST_KEY));
  // a mark from the future (a clock set back) frees the day rather than holding it for good
  return !Number.isFinite(last) || last <= 0 || last > now || now - last >= TIP_GAP_MS;
}

/**
 * Plan 333: the one admission, at display time, for every kind of hint (a tip beside its row, a line in a draft, a key
 * after the mouse): tips on and nothing shown today. Admitted, it takes the day.
 */
export function admit(now = Date.now()): boolean {
  if (!tipsOn() || !dayFree(now)) return false;
  write(LAST_KEY, String(now));
  return true;
}

export function offerTip(id: TipId, target: number): void {
  if (!tipsOn() || tipShown(id) || !dayFree()) return;
  useTips.setState({ pending: { id, target } });
}

function moments(): Partial<Record<TipId, number>> {
  try {
    const parsed: unknown = JSON.parse(read(MOMENTS_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Partial<Record<TipId, number>>) : {};
  } catch {
    return {};
  }
}

/** Plan 333: the tip's moment came; from the `after`-th time on it's offered (interest first). */
export function tipMoment(id: TipId, target: number, after: number): void {
  if (!tipsOn() || tipShown(id)) return;
  const all = moments();
  const count = (all[id] ?? 0) + 1;
  write(MOMENTS_KEY, JSON.stringify({ ...all, [id]: count }));
  if (count >= after) offerTip(id, target);
}

/** it opened: from now on it's been seen, here and in every other window */
export function markTipShown(id: TipId): void {
  write(tipKey(id), "shown");
}

const retired = new Set<(id: TipId) => void>();
/** A tip that's up in the page (an inline one) hears its feature used, to go (Codex code review #10). */
export function onTipRetired(listener: (id: TipId) => void): () => void {
  retired.add(listener);
  return () => retired.delete(listener);
}

/** Plan 333: the feature was used another way: its tip never comes (and goes, if it's up). */
export function retireTip(id: TipId): void {
  if (!tipShown(id)) markTipShown(id);
  dismissTip(id);
  for (const r of retired) r(id);
}

export function dismissTip(id: TipId): void {
  if (useTips.getState().pending?.id === id) useTips.setState({ pending: null });
}

const resets = new Set<() => void>();
/** What else keeps hints (the key hints' counts) forgets them with the tips. */
export function onTipsReset(listener: () => void): () => void {
  resets.add(listener);
  return () => resets.delete(listener);
}

/** Plan 333: Help → Show Tips Again: every tip, its moments, the key hints and the day's mark, forgotten. */
export function resetTips(): void {
  for (const id of TIPS) write(tipKey(id), null);
  write(MOMENTS_KEY, null);
  write(LAST_KEY, null);
  useTips.setState({ pending: null });
  for (const r of resets) r();
}

/** what tip `id` waits to point at, or null */
export const usePendingTip = (id: TipId): number | null => useTips((s) => (s.pending?.id === id ? s.pending.target : null));

/** Help → Show Tips Again, the palette's row: forgotten, and said (with Tips off, that they're off). */
export function showTipsAgain(): void {
  resetTips();
  snack({ id: "tips-reset", message: t(tipsOn() ? "tips.reset.done" : "tips.reset.off") });
}

/**
 * Plan 383 §3: a labelled field saved when it's done (`SavedField`), as states, so each outcome is tested. Astra's review
 * 7–8: only what the person typed is saved (leaving a field untouched never writes back a value a sync has since
 * changed); each save is numbered, and its answer counts only while it's the latest one asked (an earlier save never
 * hides or erases newer typing); a refused save keeps what was typed, shown and unsaved, so leaving the field tries again.
 */
export interface SavedState {
  /** what's typed: shown instead of the value while `local` */
  text: string;
  local: boolean;
  /** typed since it was last saved */
  dirty: boolean;
  /** the latest save asked, while it's unanswered */
  pending: number | null;
  /** the saves asked so far: each one's number */
  saves: number;
}

export const SAVED_IDLE: SavedState = { text: "", local: false, dirty: false, pending: null, saves: 0 };

/** what the field shows: what's typed, else the value as it now is (changed elsewhere, it shows) */
export const savedShown = (s: SavedState, value: string): string => (s.local ? s.text : value);

export const savedTyped = (s: SavedState, text: string): SavedState => ({ ...s, text, local: true, dirty: true });

/** Done (Return, or leaving it): what was typed goes to be saved, as save number `id`; nothing typed, nothing saved. */
export function savedEnd(s: SavedState, value: string): { state: SavedState; save: { id: number; text: string } | null } {
  if (!s.dirty || s.text === value) return { state: { ...s, dirty: false, local: s.pending !== null && s.local }, save: null };
  const id = s.saves + 1;
  return { state: { ...s, dirty: false, pending: id, saves: id }, save: { id, text: s.text } };
}

/** Save `id` answered: an older one's answer is dropped; typed since, what's typed stays; refused, it stays to try again. */
export function savedAnswered(s: SavedState, id: number, ok: boolean): SavedState {
  if (s.pending !== id) return s;
  if (!ok) return { ...s, pending: null, dirty: true };
  return { ...s, pending: null, local: s.dirty };
}

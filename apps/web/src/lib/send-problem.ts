import { create } from "zustand";
import type { Later } from "./send-later";

/** What Send found wrong with a recipient field: said at that field, gone when the field changes or the form closes (plan 158). */
export interface SendProblem {
  key: string;
  field: "to" | "cc" | "bcc";
  message: string;
  /** each refusal's own: the message is said again (and shown again) on every Send, not only the first */
  seq: number;
}

export const useSendProblem = create<{ problem: SendProblem | null }>(() => ({ problem: null }));

export function clearSendProblem(key: string): void {
  if (useSendProblem.getState().problem?.key === key) useSendProblem.setState({ problem: null });
}

let refusals = 0;
export function sayProblem(problem: Omit<SendProblem, "seq">): void {
  useSendProblem.setState({ problem: { ...problem, seq: ++refusals } });
}

/**
 * Plan 158: Send found no message (nothing written, nothing attached): it asks once, at the action row, before anything
 * is saved or sent; Send again (the question's, the button, ⌘↵) sends, Cancel or typing puts it away. `later`: what Send
 * later asked for.
 */
/**
 * What the action row asks before Send goes: no message (plan 158), a note for AI that would go as the email (plan 162,
 * after ai162-r04), a forward whose original's files couldn't come (plan 392); or, not a question, the wait while they're
 * still coming (`attaching`, plan 392).
 */
export type SendQuestion = "empty" | "note" | "files";
export const useEmptySend = create<{
  key: string | null;
  later?: Later;
  reason?: SendQuestion | "attaching";
  /** plan 392: the questions this Send already answered (each asked once, never answering another) */
  answered?: readonly SendQuestion[];
  /** plan 392 (after landing): asked once a wait ended, not by a press: focus goes to Cancel, never to Send */
  waited?: boolean;
  /** plan 392 (after landing): the original the draft forwarded when asked; "files" answers for that one only */
  forwardOf?: number | null;
}>(() => ({ key: null }));

export function clearEmptySend(key: string): void {
  if (useEmptySend.getState().key === key) useEmptySend.setState({ key: null, later: undefined, reason: undefined, answered: undefined, waited: undefined, forwardOf: undefined });
}

/** Esc in the composer while it asks: the question goes, and nothing else (the composer stays). True when it was asking. */
export function cancelEmptySend(key: string): boolean {
  if (useEmptySend.getState().key !== key) return false;
  clearEmptySend(key);
  return true;
}

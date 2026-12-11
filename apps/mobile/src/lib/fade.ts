/**
 * Plan 380: how far a model's words have faded in (the desktop's word fade-in, on the phone's text). `settled` characters
 * are in the ink, up to `mid` part-way, the rest faint; each step moves everything one stage on, so a word reaches the
 * ink two steps after it came.
 */
export interface Fade {
  text: string;
  settled: number;
  mid: number;
}

/** A text arriving: nothing of it shown yet */
export const fadeStart = (text: string): Fade => ({ text, settled: 0, mid: 0 });

/** All of it in the ink (Reduce Motion, or nothing new) */
export const fadeDone = (text: string): Fade => ({ text, settled: text.length, mid: text.length });

/**
 * The text as it is now (`step`: and a stage on). More of the same text keeps what was shown; another text (a stream
 * started again, a summary replaced) fades in from the start.
 */
export function fadeTo(f: Fade, text: string, step: boolean): Fade {
  const next = text.startsWith(f.text) ? { ...f, text } : fadeStart(text);
  return step ? { text, settled: next.mid, mid: text.length } : next;
}

/** still fading: a step is due */
export const fading = (f: Fade): boolean => f.settled < f.text.length;

/**
 * Plan 436 §2: a subject's long references (an order or ticket number) shown short in the reader, "(#PO-211…0331)", so
 * they never set the subject's shape. A run is a stretch without spaces, its brackets and quotes trimmed; it folds when
 * it's 16 characters or longer with 6 or more digits, and isn't a link or an address. The parts join back to the subject.
 */
export type SubjectPart = { text: string; folded?: string };

const MIN_RUN = 16;
const MIN_DIGITS = 6;
const HEAD = 7;
const TAIL = 4;
/** what a run's ends may carry that isn't the reference: brackets, quotes, a closing stop or comma */
const EDGE = /^([([{"'«“‘]*)(.*?)([)\]}"'»”’.,;:!?]*)$/su;

/** counted and cut by code point, never through an emoji's halves (Astra's code review, 11) */
const foldable = (run: string[]): boolean => run.length >= MIN_RUN && run.filter((c) => /\d/.test(c)).length >= MIN_DIGITS && !run.some((c) => c === "/" || c === "@");

/** the subject in parts; `folded` on a part is how it shows short. With none folded: one part, the subject. */
export function foldedSubject(subject: string): { parts: SubjectPart[]; folds: boolean } {
  const parts: SubjectPart[] = [];
  let text = "";
  for (const piece of subject.split(/(\s+)/)) {
    const [, open = "", run = "", close = ""] = EDGE.exec(piece) ?? [];
    const points = Array.from(run);
    if (!foldable(points)) {
      text += piece;
      continue;
    }
    text += open;
    if (text) parts.push({ text });
    parts.push({ text: run, folded: `${points.slice(0, HEAD).join("")}…${points.slice(-TAIL).join("")}` });
    text = close;
  }
  if (text || parts.length === 0) parts.push({ text });
  return { parts, folds: parts.some((p) => p.folded !== undefined) };
}

import { normalizeText, type AskFind, type AskFindKind } from "@terno/core";

/**
 * Plan 453: which part of each email the answer reads. Every line of the text read is scored for what the question
 * wants: the words mail writes beside the fact (`find`, from the planner), the shape of its value, a line that varies
 * between one sender's emails where the rest repeats (a code in a template), the words that found it unless its headers
 * already say them; boilerplate counts against. The best lines and their labels are kept in their own order, within
 * the email's share, and every span is the email's own text: nothing moves between emails. With nothing to go on, it's
 * the start and the stretch around the first search word, as before.
 */

/** Between two stretches of one email. */
export const GAP = "\n…\n";
/** A line longer than this is cut at its sentences: mail made from HTML is often one line. */
const LINE_MAX = 240;
/** A short line beside a chosen one comes with it: a label ("Tracking number:") or what qualifies an amount. */
const NEIGHBOUR_MAX = 160;
/** One sender's emails are compared when there are this many in the reading. */
const GROUP_MIN = 3;
/** What an email starts with, when it isn't boilerplate: it says what the email is. */
const OPENING_MAX = 160;
/** The work between two yields, and how many lines between two looks at the clock. */
const SLICE_MS = 8;
const LINES_A_LOOK = 256;
/** Distinct lines worked out once for the whole reading (a template's recur in every email); past it, each time. */
const CACHE_MAX = 4096;

const SCORE = { find: 8, shape: 6, near: 10, query: 2, slot: 10, unique: 3, constant: -2, boilerplate: -6, qualifier: 4, anyShape: 2 } as const;

export interface SelectItem {
  /** the visible text read, quotes removed */
  text: string;
  /** who sent it: one sender's emails are compared line by line */
  group: string;
  /** the words its searches found it by */
  words: readonly string[];
  /** its sender and subject: a word they already say tells nothing about the body */
  header: string;
  /** the most its passage may take */
  cap: number;
}

export interface Selected {
  text: string;
  /** less than the text read is shown */
  part: boolean;
}

interface LineMeta {
  /** normalized, spaces collapsed: what a phrase is looked for in */
  key: string;
  /** the key's hash, and its hash with the numbers gone (a template's line): what's compared between emails */
  keyHash: number;
  skeletonHash: number;
  hasDigit: boolean;
  tokens: ReadonlySet<string>;
  boilerplate: boolean;
  /** says what qualifies an amount: a refund, a currency */
  qualifier: boolean;
  /** the line without its links, where values are looked for */
  clean: string;
  /** worked out when first asked */
  codes?: string[];
  shapes?: Partial<Record<ShapeKind, boolean>>;
}
interface Line {
  start: number;
  end: number;
  score: number;
  /** shared by every line of the same text */
  meta: LineMeta;
}

const NOT_WORD = /[^\p{L}\p{N}]+/u;
const URL = /\b(?:https?:\/\/|www\.)\S+/giu;
const BOILERPLATE = /unsubscribe|dar(?:te|se)? de baja|cancelar (?:la |tu )?suscripci|privacy|privacidad|cookie|terms (?:&|and|of)|terminos (?:y condiciones|de uso)|copyright|©|all rights reserved|derechos reservados|view (?:it |this (?:email|message) )?in (?:your |a )?browser|open this email|ver (?:este correo|en (?:el|tu) navegador)|manage (?:your )?(?:email )?preferences|preferencias de correo|this email was sent to|este correo (?:fue enviado|se envio)|no-?reply|do not reply|no respondas/u;
const QUALIFIERS = new Set("refund refunded reembolso reembolsado declined rechazado rechazada failed fallido fallida cancelled canceled cancelado cancelada credit credito reversed devuelto devolucion pending pendiente usd eur gbp mxn cad crc cop ars clp pen brl dop".split(" "));
const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|ene|abr|ago|dic|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre";
const DATE = new RegExp(`\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4}\\b|\\b\\d{1,2}(?:st|nd|rd|th)?(?:\\s+de)?\\s+(?:${MONTHS})\\b|\\b(?:${MONTHS})\\.?\\s+\\d{1,2}\\b`, "iu");
/** A value's shape in a line; `known` holds what the headers already say (a subject's order number), which isn't new. */
type ShapeKind = Exclude<AskFindKind, "text">;
/** A line's codes: five digits or more in a token of six, never a date or a ZIP+4. */
const codesOf = (line: string) => [...line.matchAll(/[\p{L}\p{N}][\p{L}\p{N}-]{5,}/gu)].map((m) => m[0]).filter((t) => t.replace(/\D/g, "").length >= 5 && !/^\d{4}-\d{2}-\d{2}$|^\d{5}-\d{4}$/.test(t)).map((t) => t.toLowerCase());
const SHAPES: Record<Exclude<ShapeKind, "code">, (line: string) => boolean> = {
  amount: (line) => /[$€£¥₹₡]\s?-?\d|\b(?:usd|eur|gbp|mxn|cad|crc|cop|ars|clp|pen|brl|dop)\s?-?\d|\d\s?(?:[$€£₡]|\b(?:usd|eur|gbp|mxn|cad|crc|cop|ars|clp|pen|brl|dop)\b)|\b\d{1,3}(?:[.,]\d{3})*[.,]\d{2}\b/iu.test(line),
  date: (line) => DATE.test(line),
  address: (line) => /\b\d{1,5}\s+\p{L}[\p{L}.'-]*(?:\s+\p{L}[\p{L}.'-]*){0,4}\s+(?:street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|way|court|ct)\b|\b(?:calle|avenida|av\.|carrera|paseo|street|avenue)\s+[\p{L}\p{N}]+.{0,40}\d/iu.test(line),
};

/** Whether a line holds a value of the kind; `known` holds what the headers already say (a subject's order number), which isn't new. */
function shapeIn(line: LineMeta, kind: ShapeKind, known: string): boolean {
  if (kind === "code") return (line.codes ??= codesOf(line.clean)).some((c) => !known.includes(c));
  const shapes = (line.shapes ??= {});
  return (shapes[kind] ??= SHAPES[kind](line.clean));
}

/** A word or phrase as search reads it: its parts side by side, whatever lies between. */
interface Matcher {
  first: string;
  phrase: RegExp | null;
}
function matcherOf(word: string): Matcher | null {
  const parts = normalizeText(word).split(NOT_WORD).filter(Boolean);
  if (!parts.length) return null;
  const escaped = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return { first: parts[0]!, phrase: parts.length > 1 ? new RegExp(`(?<![\\p{L}\\p{N}])${escaped.join("[^\\p{L}\\p{N}]+")}(?![\\p{L}\\p{N}])`, "u") : null };
}
const matches = (m: Matcher, line: LineMeta) => line.tokens.has(m.first) && (!m.phrase || m.phrase.test(line.key));

/** FNV-1a: one sender's lines are counted by hash, so a reading of many distinct lines holds numbers, not text. */
function hashOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

function metaOf(raw: string): LineMeta {
  const key = normalizeText(raw).replace(/\s+/g, " ");
  const clean = raw.replace(URL, " ");
  const tokens = new Set(key.split(NOT_WORD).filter(Boolean));
  return { key, keyHash: hashOf(key), skeletonHash: hashOf(key.replace(/\d+/g, "#")), hasDigit: /\d/.test(key), tokens, boilerplate: BOILERPLATE.test(key) || clean.trim().length < raw.length / 2, qualifier: [...tokens].some((t) => QUALIFIERS.has(t)), clean };
}

/** A pause the slicer allows; false: stopped. */
type Breathe = () => Promise<boolean>;

/**
 * The text's lines: each newline, each sentence and each wide break inside one (mail made from HTML is often one line,
 * its blocks set apart by runs of spaces), so one template's sentences are the same lines in every email; a piece still
 * past 240 is cut at a space near its end. None is empty or only punctuation. Null: stopped.
 */
async function linesOf(text: string, cache: Map<string, LineMeta>, breathe: Breathe): Promise<Line[] | null> {
  const out: Line[] = [];
  const isSpace = (i: number) => /\s/u.test(text[i]!);
  const add = (start: number, end: number) => {
    const raw = text.slice(start, end);
    if (!/[\p{L}\p{N}].*[\p{L}\p{N}]|[\p{N}]/u.test(raw)) return;
    // one template's lines recur in every email: each is worked out once, within a bound
    let meta = cache.get(raw);
    if (!meta) {
      meta = metaOf(raw);
      if (cache.size < CACHE_MAX) cache.set(raw, meta);
    }
    out.push({ start, end, meta, score: 0 });
  };
  const push = (start: number, end: number) => {
    while (start < end && isSpace(start)) start++;
    while (end > start && isSpace(end - 1)) end--;
    while (end - start > LINE_MAX) {
      // a space in the piece's last three quarters, looked for there only: text with none is cut where it stands (Codex review)
      let cut = start + LINE_MAX;
      while (cut > start + LINE_MAX / 4 && text[cut] !== " ") cut--;
      if (cut <= start + LINE_MAX / 4) cut = start + LINE_MAX;
      add(start, cut);
      start = cut;
      while (start < end && isSpace(start)) start++;
    }
    if (start < end) add(start, end);
  };
  // a sentence's end, a run of three spaces or more, or a hair or zero-width space: where a block ends
  const BREAK = /[.!?;](?=\s)|\n|[ \t]{3,}|[\u200a\u200b\u2009]+/gu;
  let at = 0;
  let looked = 0;
  for (const m of text.matchAll(BREAK)) {
    const end = /[.!?;]/u.test(m[0]) ? m.index + 1 : m.index;
    push(at, end);
    at = m.index + m[0].length;
    if (out.length - looked >= LINES_A_LOOK) {
      looked = out.length;
      if (!(await breathe())) return null;
    }
  }
  push(at, text.length);
  return out;
}

/** Where a word starts in the raw text. NFKD can change a length, so a position through it is near enough for a window. */
export function locate(text: string, words: readonly string[]): number {
  const normalized = normalizeText(text);
  let at = -1;
  for (const word of words) {
    const parts = normalizeText(word).split(NOT_WORD).filter(Boolean);
    const i = parts.length > 1 ? normalized.search(new RegExp(parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^\\p{L}\\p{N}]+"), "u")) : normalized.indexOf(parts[0] ?? normalizeText(word));
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return -1;
  return normalized.length === text.length ? at : Math.floor((at / normalized.length) * text.length);
}

/** The start of a message, and the stretch around the first word it was found by: what's read when nothing scores. */
export function passageOf(text: string, words: readonly string[], headChars = 400, aroundChars = 2000): string {
  const head = text.slice(0, headChars);
  const at = locate(text, words);
  if (at < 0 || text.length <= headChars) return head;
  const half = Math.floor(aroundChars / 2);
  const from = Math.max(headChars, at - half);
  if (from >= text.length) return head;
  const around = text.slice(from, from + aroundChars);
  return from === headChars ? head + around : head + GAP + around;
}

interface Group {
  size: number;
  /** a line's hash: in how many of the group's emails */
  exact: Map<number, number>;
  /** the hash with its numbers gone: a template's line */
  skeleton: Map<number, number>;
}

/**
 * Every item's passage, in order; null when stopped. Linear in the text: one sender's emails are counted line by line
 * first, then each email's lines are scored and chosen from, and let go before the next (Codex review: nothing of a
 * reading's lines is held across it but counts).
 */
export async function selectPassages(items: readonly SelectItem[], find: AskFind | null, o: { yieldTo?: () => Promise<void>; signal?: { readonly aborted: boolean } } = {}): Promise<Selected[] | null> {
  let last = performance.now();
  const breathe: Breathe = async () => {
    if (o.signal?.aborted) return false;
    if (o.yieldTo && performance.now() - last > SLICE_MS) {
      await o.yieldTo();
      last = performance.now();
    }
    return !o.signal?.aborted;
  };
  const findMatchers = (find?.words ?? []).flatMap((w) => matcherOf(w) ?? []);
  const shape = find && find.kind !== "text" ? find.kind : null;
  const anyShape = (line: LineMeta, known: string) => shapeIn(line, "code", known) || shapeIn(line, "amount", known) || shapeIn(line, "date", known);
  const cache = new Map<string, LineMeta>();

  // what one sender's emails share
  const groups = new Map<string, Group>();
  const sizes = new Map<string, number>();
  for (const item of items) sizes.set(item.group, (sizes.get(item.group) ?? 0) + 1);
  for (const item of items) {
    const size = sizes.get(item.group)!;
    if (size < GROUP_MIN) continue;
    if (!(await breathe())) return null;
    const group = groups.get(item.group) ?? { size, exact: new Map(), skeleton: new Map() };
    groups.set(item.group, group);
    // the lines of an email that's read whole are compared too: it's of the template
    const lines = await linesOf(item.text, cache, breathe);
    if (!lines) return null;
    const own = new Map<number, number>();
    for (const { meta } of lines) own.set(meta.keyHash, meta.skeletonHash);
    for (const [key, skeleton] of own) {
      group.exact.set(key, (group.exact.get(key) ?? 0) + 1);
      group.skeleton.set(skeleton, (group.skeleton.get(skeleton) ?? 0) + 1);
    }
  }

  const out: Selected[] = [];
  for (const item of items) {
    if (!(await breathe())) return null;
    if (item.text.length <= item.cap) {
      out.push({ text: item.text, part: false });
      continue;
    }
    const own = await linesOf(item.text, cache, breathe);
    if (!own) return null;
    if (!own.length) {
      out.push({ text: item.text.slice(0, item.cap), part: true });
      continue;
    }
    const known = item.header.toLowerCase();
    const header = new Set(normalizeText(item.header).split(NOT_WORD).filter(Boolean));
    // a word the sender or subject already says found the email, and says nothing about where the fact is
    const queryMatchers = item.words.flatMap((w) => matcherOf(w) ?? []).filter((m) => !(header.has(m.first) && !m.phrase));
    const group = groups.get(item.group);
    const constantAt = group ? Math.max(2, Math.ceil(group.size / 2)) : Infinity;
    const finds = own.map((line) => findMatchers.filter((m) => matches(m, line.meta)).length);
    for (const [i, { meta: line }] of own.entries()) {
      if (i % LINES_A_LOOK === LINES_A_LOOK - 1 && !(await breathe())) return null;
      const hasShape = shape ? shapeIn(line, shape, known) : false;
      let score = SCORE.find * Math.min(2, finds[i]!) + SCORE.query * Math.min(2, queryMatchers.filter((m) => matches(m, line)).length);
      if (hasShape) score += SCORE.shape;
      else if (!shape && anyShape(line, known)) score += SCORE.anyShape;
      // a label and its value, on one line or side by side
      if (hasShape && (finds[i]! || finds[i - 1] || finds[i + 1])) score += SCORE.near;
      const wanted = shape ? hasShape : anyShape(line, known);
      if (group) {
        const exact = group.exact.get(line.keyHash) ?? 0;
        if (exact >= constantAt) score += SCORE.constant;
        // a template's line whose value changes from email to email: the value is what this email says (Codex review:
        // what's wanted outranks what merely varies, such as a delivery window's dates)
        else if (line.hasDigit && (group.skeleton.get(line.skeletonHash) ?? 0) >= 2) score += wanted ? SCORE.slot : SCORE.unique;
        else score += SCORE.unique;
      }
      // what qualifies an amount (a refund, a currency) stays with it
      if ((!shape || shape === "amount") && line.qualifier) score += SCORE.qualifier;
      if (line.boilerplate) score += SCORE.boilerplate;
      own[i]!.score = score;
    }
    out.push(choose(item, own));
  }
  return out;
}

/**
 * The email's best line and its likeliest neighbour first, then what it opens with, the other good lines with theirs,
 * and what's nearest them, in its order. What a line adds is counted exactly as it will be joined (Codex review): a
 * line beside a chosen one adds what lies between them, one apart adds a gap.
 */
function choose(item: SelectItem, own: Line[]): Selected {
  const ranked = own.map((_, i) => i).filter((i) => own[i]!.score > 0).sort((a, b) => own[b]!.score - own[a]!.score || a - b);
  if (!ranked.length) {
    const head = Math.min(400, Math.floor(item.cap / 3));
    return { text: passageOf(item.text, item.words, head, Math.max(0, item.cap - head - GAP.length)).slice(0, item.cap), part: true };
  }
  const chosen = new Set<number>();
  let size = 0;
  const delta = (i: number) => {
    const before = chosen.has(i - 1);
    const after = chosen.has(i + 1);
    if (before && after) return own[i + 1]!.start - own[i - 1]!.end - GAP.length;
    if (before) return own[i]!.end - own[i - 1]!.end;
    if (after) return own[i + 1]!.start - own[i]!.start;
    return own[i]!.end - own[i]!.start + (chosen.size ? GAP.length : 0);
  };
  const add = (i: number) => {
    if (i < 0 || i >= own.length || chosen.has(i)) return false;
    const cost = delta(i);
    if (size + cost > item.cap) return false;
    chosen.add(i);
    size += cost;
    return true;
  };
  const short = (i: number) => i >= 0 && i < own.length && !own[i]!.meta.boilerplate && own[i]!.end - own[i]!.start <= NEIGHBOUR_MAX;
  // a line, and its short neighbours, the one that says more first (a failed payment beside its amount; Codex review)
  const withNeighbours = (i: number) => {
    if (!add(i)) return;
    for (const n of [i - 1, i + 1].filter(short).sort((a, b) => own[b]!.score - own[a]!.score)) add(n);
  };
  withNeighbours(ranked[0]!);
  // what it is: its first lines that aren't boilerplate
  let opening = Math.min(OPENING_MAX, Math.floor(item.cap * 0.15));
  for (const [i, line] of own.entries()) {
    if (line.meta.boilerplate) continue;
    if (line.end - line.start > opening || !add(i)) break;
    opening -= line.end - line.start;
  }
  for (const i of ranked.slice(1)) withNeighbours(i);
  // the best line alone is past the share: the stretch of it that fits
  if (!chosen.size) {
    const best = own[ranked[0]!]!;
    const from = Math.max(0, Math.min(best.start, best.end - item.cap));
    return { text: item.text.slice(from, from + item.cap), part: true };
  }
  // the room left: what lies nearest the chosen lines, as a window around them would
  const distance = own.map(() => Infinity);
  let seen = -Infinity;
  for (let i = 0; i < own.length; i++) distance[i] = chosen.has(i) ? ((seen = i), 0) : i - seen;
  seen = Infinity;
  for (let i = own.length - 1; i >= 0; i--) distance[i] = chosen.has(i) ? ((seen = i), 0) : Math.min(distance[i]!, seen - i);
  for (const i of own.map((_, i) => i).filter((i) => !chosen.has(i) && !own[i]!.meta.boilerplate).sort((a, b) => distance[a]! - distance[b]! || a - b)) add(i);

  // the stretches, in the email's order; what lies between two lines side by side is the email's own
  const order = [...chosen].sort((a, b) => a - b);
  const runs: string[] = [];
  let from = order[0]!;
  for (let k = 1; k <= order.length; k++) {
    if (k < order.length && order[k] === order[k - 1]! + 1) continue;
    runs.push(item.text.slice(own[from]!.start, own[order[k - 1]!]!.end));
    from = order[k]!;
  }
  return { text: runs.join(GAP), part: true };
}

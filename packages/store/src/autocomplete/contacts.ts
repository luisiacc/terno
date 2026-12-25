import { cleanFromName, type Address, type PersonEntry } from "@terno/core";
import type { ContactMessage } from "../autocomplete-source";
import type { Revision } from "../search";
import { packSnapshot, readSnapshot, sealSnapshot, type SectionReader, type SnapshotKind } from "../instant/snapshot";
import { sortSliced, type SliceClock } from "../instant/slices";
import { Bitset } from "./bitset";
import { CJK, fold } from "./fold";

/**
 * The recipient index (plan 18 §3): one contact per address seen in mail
 * headers, ranked by how often and how recently you wrote to them (above
 * people who only wrote to you), found by prefixes of their name words,
 * initials, address and domain. Everything lives in typed arrays and one
 * sorted token segment plus a small sorted delta, so a keystroke is a few
 * binary searches and a walk over typed arrays: no strings built, nothing
 * read from the database.
 */

export interface ContactHit {
  name: string;
  email: string;
}

export interface SuggestOptions {
  /** addresses already in the draft's fields (any case) */
  exclude?: Iterable<string>;
  /** the draft's account: its correspondents rank a little higher */
  accountId?: number;
  limit?: number;
}

export interface ContactCaps {
  maxBytes: number;
  maxContacts: number;
}

const MiB = 1024 * 1024;
export const DESKTOP_CONTACT_CAPS: ContactCaps = { maxBytes: 64 * MiB, maxContacts: 250_000 };
export const WEB_CONTACT_CAPS: ContactCaps = { maxBytes: 40 * MiB, maxContacts: 150_000 };

const DAY = 86_400_000;
/** half-life of a message's weight: recency and frequency in one number */
const HALF_LIFE = 120 * DAY;
const T0 = Date.UTC(2020, 0, 1);
const SENT_WEIGHT = 3;
const CO_RECIPIENT = 0.25;
const AUTOMATED_PENALTY = 0.1;
const CLASS_WEIGHT = [0, 0.3, 0.6, 1];
const WHOLE_TOKEN = 1.5;
const SAME_ACCOUNT = 1.25;
/**
 * People you wrote to rank above people who only wrote to you: their key is
 * scaled by 2^500 (exact for doubles), far above any other key (weights stay
 * within about 2^±160 for any date from 1970 on), so one comparison orders
 * the tier and the score.
 */
const TIER = 2 ** 500;
const MAX_TOKEN = 32;
const MAX_NAMES = 3;
/** plan 228: alternates kept, at most: two of each kind (their own names, names others gave), never more in all */
const MAX_ALTS = 2 * (MAX_NAMES - 1);
const MAX_NAME_TOKENS = 12;
const DELTA_MAX = 4096;
const SHORT_CACHE = 32;
/** what a JS string costs beyond its characters (header, its slot in an array) */
const STRING_OVERHEAD = 32;
const MAP_ENTRY = 64;

const OWN = 1;
const AUTOMATED = 2;
const DEAD = 4;
/** a sender whose mail was marked as spam after it was counted (not suggested unless written to) */
const SPAM = 8;
/** plan 161: someone mail you received was from (not only a co-recipient of it): a sentence's "from Uber" can name them */
const SENDER = 16;
/** plan 228: the shown name is one they gave themselves (their own From), which no name others gave them replaces */
const NAMED = 32;
/** plan 446: the address was seen in live mail (not Spam, not Trash), in an account `liveIn` holds or one past the 32 */
const LIVE = 64;
/** plan 446: the shown name was, as `LIVE` for the address (in `nameIn`'s accounts or one past the 32) */
const NAME_LIVE = 128;

const AUTOMATED_LOCAL = /^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|notifications?|bounces?|bounce[-+.].*|noreply[-+.].*)$/;
const COMMON_DOMAINS = new Set(["gmail", "googlemail", "outlook", "hotmail", "live", "msn", "yahoo", "ymail", "icloud", "me", "mac", "aol", "proton", "protonmail", "pm", "gmx", "mail", "zoho", "yandex", "fastmail", "hey", "qq", "163", "126", "naver", "web", "orange", "free", "libero"]);
const VALID = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
const NAME_SPLIT = /[\s,.;:()[\]{}<>"|/\\_+\-–—·•]+/u;
const LOCAL_SPLIT = /[._+-]+/;
/** plan 446: what may follow an address's first piece in its local part (LOCAL_SPLIT's characters) */
const LOCAL_DELIMITERS = [".", "_", "+", "-"] as const;
/** what separates the words of a query */
const TERM_SPLIT = /[\s,;<>"()'.+_-]+/;

/** An address as a key: trimmed, lowercased, `mailto:` and angle brackets dropped; null when it isn't one. */
export function normalizeEmail(email: string): string | null {
  let e = email.trim().replace(/^mailto:/i, "");
  if (e.startsWith("<") && e.endsWith(">")) e = e.slice(1, -1);
  e = e.normalize("NFC").toLowerCase();
  return e.length <= 320 && VALID.test(e) ? e : null;
}

/** A name unquoted and collapsed (and what other clients mangle undone: plan 34). */
function tidyName(name: string): string {
  let n = cleanFromName(name).trim();
  if (n.length >= 2 && ((n.startsWith('"') && n.endsWith('"')) || (n.startsWith("'") && n.endsWith("'")))) n = n.slice(1, -1).trim();
  return n.replace(/\s+/g, " ").slice(0, 200);
}

/** A display name worth showing: tidy, not an address, nor the address's local part (a header's placeholder). */
export function cleanName(name: string, email: string): string {
  const n = tidyName(name);
  const lower = n.toLowerCase();
  if (!n || n.includes("@") || lower === email || lower === email.slice(0, email.lastIndexOf("@"))) return "";
  return n;
}

/** "Patel, Arjun" reads as "Arjun Patel" (one comma: the directory format). */
function nameWords(name: string): string[] {
  const parts = name.split(",");
  const ordered = parts.length === 2 && parts[0]!.trim() && parts[1]!.trim() ? `${parts[1]} ${parts[0]}` : name;
  return fold(ordered.replace(/['’]/g, "")).split(NAME_SPLIT).filter(Boolean);
}

type Tokens = Map<string, number>;

function addToken(out: Tokens, t: string, cls: number): void {
  if (!t) return;
  const tok = t.length > MAX_TOKEN ? t.slice(0, MAX_TOKEN) : t;
  if ((out.get(tok) ?? 0) < cls) out.set(tok, cls);
}

/** A name's tokens: words (the first strongest), CJK suffixes, initials. */
export function nameTokens(name: string, out: Tokens = new Map()): Tokens {
  const words = nameWords(name).slice(0, MAX_NAME_TOKENS);
  words.forEach((w, i) => {
    addToken(out, w, i === 0 ? 3 : 2);
    // names written without spaces: every suffix is a place a given name can start
    if (CJK.test(w)) for (let s = 1; s < w.length && s < 8; s++) addToken(out, w.slice(s), 2);
  });
  if (words.length >= 2) addToken(out, words.slice(0, 4).map((w) => w[0]).join(""), 1);
  return out;
}

/** An address's tokens: the local part, its pieces, the domain's first label and its own label (unless a mail provider's). */
export function addressTokens(email: string, out: Tokens = new Map()): Tokens {
  const at = email.lastIndexOf("@");
  const local = email.slice(0, at);
  addToken(out, local, 3);
  const pieces = local.split(LOCAL_SPLIT).filter(Boolean);
  for (let i = 1; i < pieces.length; i++) addToken(out, pieces[i]!, 2);
  const label = email.slice(at + 1).split(".")[0] ?? "";
  if (label && !COMMON_DOMAINS.has(label)) addToken(out, label, 1);
  // plan 161: and the domain's own label, so "Netflix" finds info@account.netflix.com
  const own = domainLabel(email);
  if (own && own !== label && !COMMON_DOMAINS.has(own)) addToken(out, own, 1);
  return out;
}

/** a second level that's the registry's, not the sender's (mercadolibre.com.mx, bbc.co.uk) */
const REGISTRY = new Set(["co", "com", "net", "org", "gob", "gov", "edu", "ac"]);

/** An address's domain, its own label: netflix of account.netflix.com, mercadolibre of mercadolibre.com.mx; never a subdomain's. */
export function domainLabel(email: string): string {
  const labels = fold(email.slice(email.lastIndexOf("@") + 1)).split(".").filter(Boolean);
  labels.pop();
  if (labels.length > 1 && REGISTRY.has(labels.at(-1)!)) labels.pop();
  return labels.at(-1) ?? "";
}

export function contactTokens(email: string, names: readonly string[]): Tokens {
  const out = addressTokens(email);
  for (const n of names) nameTokens(n, out);
  return out;
}

/** Message weight: doubles every HALF_LIFE, so sums compare frequency and recency at once without rescaling. */
const weightAt = (t: number) => Math.pow(2, (Math.max(0, t) - T0) / HALF_LIFE);

/** A token's first character as a mask bit: a–z, a digit (26), anything else (27). */
function initialBit(code: number): number {
  return code >= 97 && code <= 122 ? 1 << (code - 97) : code >= 48 && code <= 57 ? 1 << 26 : 1 << 27;
}
const OTHER_BIT = 1 << 27;
const DIGIT_BIT = 1 << 26;

/** Bytes a string takes in V8 (one byte a character for Latin-1, two otherwise) plus its overhead. */
function stringBytes(s: string): number {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 255) return s.length * 2 + STRING_OVERHEAD;
  return s.length + STRING_OVERHEAD;
}

/**
 * The sorted tokens. `chars` holds them encoded as bytes (encodeUnits: one
 * byte per UTF-16 unit below 0xFF, three otherwise), whose byte order is the
 * units' order and whose prefixes are the units' prefixes: comparisons work on
 * bytes, and folded tokens (mostly ASCII) take one byte a character.
 */
interface Segment {
  chars: Uint8Array;
  start: Uint32Array;
  len: Uint8Array;
  ids: Int32Array;
  cls: Uint8Array;
  count: number;
}

const EMPTY_SEGMENT: Segment = { chars: new Uint8Array(0), start: new Uint32Array(0), len: new Uint8Array(0), ids: new Int32Array(0), cls: new Uint8Array(0), count: 0 };

interface Delta {
  tok: string[];
  id: number[];
  cls: number[];
}

const emptyDelta = (): Delta => ({ tok: [], id: [], cls: [] });

/** A string in the segment's byte encoding. */
function encodeString(s: string): Uint8Array {
  const units = new Uint16Array(s.length);
  for (let i = 0; i < s.length; i++) units[i] = s.charCodeAt(i);
  return encodeUnits(units);
}

/** The main segment's entry i against encoded bytes, bytewise (= by UTF-16 units). */
function cmpEntry(seg: Segment, i: number, s: Uint8Array): number {
  const start = seg.start[i]!;
  const len = seg.len[i]!;
  const n = Math.min(len, s.length);
  for (let k = 0; k < n; k++) {
    const d = seg.chars[start + k]! - s[k]!;
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return len === s.length ? 0 : len < s.length ? -1 : 1;
}

function entryHasPrefix(seg: Segment, i: number, prefix: Uint8Array): boolean {
  if (seg.len[i]! < prefix.length) return false;
  const start = seg.start[i]!;
  for (let k = 0; k < prefix.length; k++) if (seg.chars[start + k] !== prefix[k]) return false;
  return true;
}

/** [lo, hi) of the entries starting with `prefix` (encoded). */
function segmentRange(seg: Segment, prefix: Uint8Array): [number, number] {
  let lo = 0;
  let hi = seg.count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cmpEntry(seg, mid, prefix) < 0) lo = mid + 1;
    else hi = mid;
  }
  const from = lo;
  hi = seg.count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (entryHasPrefix(seg, mid, prefix)) lo = mid + 1;
    else hi = mid;
  }
  return [from, lo];
}

function deltaRange(d: Delta, prefix: string): [number, number] {
  let lo = 0;
  let hi = d.tok.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (d.tok[mid]! < prefix) lo = mid + 1;
    else hi = mid;
  }
  const from = lo;
  hi = d.tok.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (d.tok[mid]!.startsWith(prefix)) lo = mid + 1;
    else hi = mid;
  }
  return [from, lo];
}

/** Code units as bytes: one per unit below 0xFF, else 0xFF and the unit's two bytes (half of UTF-16 for mail's mostly Latin text). */
function encodeUnits(units: Uint16Array): Uint8Array {
  let size = units.length;
  for (let i = 0; i < units.length; i++) if (units[i]! >= 0xff) size += 2;
  const out = new Uint8Array(size);
  let at = 0;
  for (let i = 0; i < units.length; i++) {
    const c = units[i]!;
    if (c < 0xff) out[at++] = c;
    else {
      out[at++] = 0xff;
      out[at++] = c >> 8;
      out[at++] = c & 0xff;
    }
  }
  return out;
}

/** The encoded length of a string (encodeUnits). */
function encodedLength(s: string): number {
  let n = s.length;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) >= 0xff) n += 2;
  return n;
}

/** Writes a string encoded at `at`; returns the bytes written. */
function writeEncoded(s: string, dst: Uint8Array, at: number): number {
  let k = at;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0xff) dst[k++] = c;
    else {
      dst[k++] = 0xff;
      dst[k++] = c >> 8;
      dst[k++] = c & 0xff;
    }
  }
  return k - at;
}

async function decodeUnits(bytes: Uint8Array, count: number, clock: SliceClock): Promise<Uint16Array> {
  const out = new Uint16Array(count);
  let k = 0;
  for (let i = 0; i < bytes.length; ) {
    if (k >= count) throw new Error("snapshot characters overflow");
    const b = bytes[i]!;
    if (b !== 0xff) {
      out[k++] = b;
      i++;
    } else {
      if (i + 2 >= bytes.length) throw new Error("snapshot characters truncated");
      out[k++] = (bytes[i + 1]! << 8) | bytes[i + 2]!;
      i += 3;
    }
    if ((k & 262143) === 0) await clock.tick();
  }
  if (k !== count) throw new Error("snapshot characters misaligned");
  return out;
}

/** Strings as lengths and encoded bytes (see encodeUnits), in slices. */
async function packStrings(list: readonly string[], clock: SliceClock): Promise<{ lens: Uint32Array; bytes: Uint8Array }> {
  const lens = new Uint32Array(list.length);
  let total = 0;
  for (let i = 0; i < list.length; i++) {
    const s = list[i]!;
    lens[i] = s.length;
    total += encodedLength(s);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (let i = 0; i < list.length; i++) {
    at += writeEncoded(list[i]!, bytes, at);
    if ((i & 8191) === 0) await clock.tick();
  }
  return { lens, bytes };
}

async function unpackStrings(s: SectionReader, name: string, clock: SliceClock): Promise<string[]> {
  const lens = s.u32(`${name}.lens`);
  let total = 0;
  for (let i = 0; i < lens.length; i++) total += lens[i]!;
  const units = await decodeUnits(s.u8(`${name}.bytes`), total, clock);
  const out: string[] = [];
  let at = 0;
  for (let i = 0; i < lens.length; i++) {
    const end = at + lens[i]!;
    out.push(String.fromCharCode.apply(null, units.subarray(at, end) as unknown as number[]));
    at = end;
    if ((i & 4095) === 0) await clock.tick();
  }
  return out;
}

// format 4: names cleaned as plan 34 reads them (older snapshots rebuild once)
// plan 161: tokenizer 2 indexes a domain's own label (netflix of account.netflix.com); format 5 holds SENDER
// plan 228: format 6 tells names people gave themselves from names others gave them (NAMED, altSelf)
// plan 287: format 7 holds the accounts you wrote to each contact from (sentIn) and a last date per account for
// contacts seen in more than one (lastById, lastByLen, lastBy)
// plan 446: format 8 holds the accounts each address and name was seen in live mail (liveIn, nameIn, altIn, altLive)
export const CONTACTS_SNAPSHOT: Omit<SnapshotKind, "identity"> = { tokenizer: 2, format: 8 };

/**
 * Plan 287: People's filter as the index applies it: seen in one of `accounts` (absent: any), and the last message with
 * them there no older than `since` (absent: any time).
 */
export interface PeopleScope {
  accounts?: readonly number[];
  since?: number;
  /** a custom range's end: the last message no newer than this */
  until?: number;
}

/**
 * Plan 446: someone a span names, with the accounts live mail with them was in, of those the lookup may read (the index
 * tells apart its first 32 accounts).
 */
export interface PersonHit extends ContactHit {
  accounts: number[];
}

export interface LookupPeopleOptions {
  /** only people seen in one of these accounts (absent: any; empty: none) */
  accounts?: readonly number[];
  /** plan 211: accounts the AI may not read; someone known only through them isn't named */
  excludeAccounts?: readonly number[];
}

export interface PeopleLookup {
  /** everyone the span names exactly, best first, never cut */
  exact: PersonHit[];
  /** only when `exact` is empty: those it names with a typo or two; never to be picked for the user */
  suggested: PersonHit[];
  /** false: an account in the scope or exclusions is past the index's 32, so who was seen there can't be told */
  complete: boolean;
}

/**
 * Plan 446: how far a word may be from someone's token to suggest them (optimal string alignment: a swap of two
 * neighbours is one edit, so "estrein" is one from "esterin"). Words under 4 letters have too many neighbours; 4–5
 * letters take one edit ("anna" → "ana", "jon"); 6 or more take two.
 */
export function typoReach(length: number): number {
  return length < 4 ? 0 : length <= 5 ? 1 : 2;
}

/** a token of a person's own (name words and their pieces, the address's local part and its pieces): not initials or a domain's label (class 1) */
const PERSONAL_CLASS = 2;

/** Sorted tokens as the typo walk reads them: the main segment's bytes or a delta's code units, compared alike. */
interface SortedTokens {
  count: number;
  len(i: number): number;
  at(i: number, k: number): number;
  id(i: number): number;
  cls(i: number): number;
  /** the first entry after i whose first `depth` units aren't entry i's */
  past(i: number, depth: number): number;
}

function segmentTokens(seg: Segment): SortedTokens {
  const sharesPrefix = (j: number, i: number, depth: number) => {
    if (seg.len[j]! < depth) return false;
    const a = seg.start[i]!;
    const b = seg.start[j]!;
    for (let k = 0; k < depth; k++) if (seg.chars[a + k] !== seg.chars[b + k]) return false;
    return true;
  };
  return {
    count: seg.count,
    len: (i) => seg.len[i]!,
    at: (i, k) => seg.chars[seg.start[i]! + k]!,
    id: (i) => seg.ids[i]!,
    cls: (i) => seg.cls[i]!,
    past: (i, depth) => {
      let lo = i + 1;
      let hi = seg.count;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (sharesPrefix(mid, i, depth)) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    },
  };
}

function deltaTokens(d: Delta): SortedTokens {
  return {
    count: d.tok.length,
    len: (i) => d.tok[i]!.length,
    at: (i, k) => d.tok[i]!.charCodeAt(k),
    id: (i) => d.id[i]!,
    cls: (i) => d.cls[i]!,
    past: (i, depth) => {
      const prefix = d.tok[i]!.slice(0, depth);
      let lo = i + 1;
      let hi = d.tok.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (d.tok[mid]!.startsWith(prefix)) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    },
  };
}

/**
 * Plan 446: every token within `reach` edits of `word` (its units, all below 0xFF, so the segment's bytes are its units),
 * as one walk over the sorted tokens: entries sharing a prefix share its rows of the distance table, and a prefix whose
 * row is past `reach` everywhere skips, by one binary search, every token it starts. Only the prefixes still in reach
 * are visited, never every token. (The scan twin of the perf gate doesn't skip: same answers, every token read.)
 */
function walkTypos(src: SortedTokens, word: Uint8Array, reach: number, visit: (i: number, distance: number) => void): void {
  const L = word.length;
  const rows: Int32Array[] = [Int32Array.from({ length: L + 1 }, (_, j) => j)];
  const row = (d: number) => (rows[d] ??= new Int32Array(L + 1));
  // rows[0..valid] are those of entry `prev`'s first `valid` units
  let prev = -1;
  let valid = 0;
  let i = 0;
  while (i < src.count) {
    const len = src.len(i);
    let d = 0;
    if (prev >= 0) {
      const cap = Math.min(valid, len, src.len(prev));
      while (d < cap && src.at(i, d) === src.at(prev, d)) d++;
    }
    let skipped = false;
    for (; d < len; d++) {
      const c = src.at(i, d);
      const before = d > 0 ? src.at(i, d - 1) : -1;
      const up = row(d);
      const cur = row(d + 1);
      cur[0] = d + 1;
      let min = cur[0]!;
      for (let j = 1; j <= L; j++) {
        let v = Math.min(up[j]! + 1, cur[j - 1]! + 1, up[j - 1]! + (c === word[j - 1] ? 0 : 1));
        // a swap of two neighbours (optimal string alignment)
        if (d > 0 && j > 1 && c === word[j - 2] && before === word[j - 1]) v = Math.min(v, rows[d - 1]![j - 2]! + 1);
        cur[j] = v;
        if (v < min) min = v;
      }
      // nothing this prefix starts comes back within reach (a swap reaches two rows back, but a cell of this row is
      // within one of it, so the cut holds for swaps too)
      if (min > reach && !scanForTests) {
        prev = i;
        valid = d;
        i = src.past(i, d + 1);
        skipped = true;
        break;
      }
    }
    if (skipped) continue;
    prev = i;
    valid = len;
    // the same token for many people: the run is read once (those within reach visited, the rest skipped together)
    const run = sameRun(src, i, len);
    const distance = rows[len]![L]!;
    if (distance <= reach) for (let j = i; j < run; j++) visit(j, distance);
    i = run;
  }
}

/** The first entry after i that isn't entry i's token: equal ones come first among those it starts, then longer ones. */
function sameRun(src: SortedTokens, i: number, len: number): number {
  let lo = i + 1;
  let hi = src.past(i, len);
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (src.len(mid) === len) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Plan 446: who is in every set (an exact word, 0 edits) or map (edits by id), their edits added up; the smallest walked. */
function intersect(each: readonly (ReadonlySet<number> | ReadonlyMap<number, number>)[]): [number, number][] {
  const order = [...each].sort((a, b) => a.size - b.size);
  const edits = (s: ReadonlySet<number> | ReadonlyMap<number, number>, id: number): number | undefined => (s instanceof Map ? s.get(id) : s.has(id) ? 0 : undefined);
  const out: [number, number][] = [];
  const first = order[0];
  if (!first) return out;
  for (const id of first.keys()) {
    let sum = 0;
    let every = true;
    for (let k = 0; k < order.length && every; k++) {
      const e = edits(order[k]!, id);
      if (e === undefined) every = false;
      else sum += e;
    }
    if (every) out.push([id, sum]);
  }
  return out;
}

/** Plan 446: optimal string alignment distance (a swap of neighbours is one edit), or reach + 1 once it's past `reach`. */
export function osaDistance(a: string, b: string, reach: number): number {
  if (Math.abs(a.length - b.length) > reach) return reach + 1;
  let back = new Int32Array(b.length + 1);
  let up = Int32Array.from({ length: b.length + 1 }, (_, j) => j);
  let cur = new Int32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let min = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(up[j]! + 1, cur[j - 1]! + 1, up[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, back[j - 2]! + 1);
      cur[j] = v;
      if (v < min) min = v;
    }
    if (min > reach) return reach + 1;
    [back, up, cur] = [up, cur, back];
  }
  return Math.min(up[b.length]!, reach + 1);
}

/**
 * Plan 446: the edits it takes for every word to be one of these tokens (exactly; with `reaches`, each within its
 * reach), or null when one isn't.
 */
function matchWords(tokens: readonly string[], words: readonly string[], reaches: readonly number[] | null): number | null {
  let sum = 0;
  for (let k = 0; k < words.length; k++) {
    const w = words[k]!;
    const reach = reaches?.[k] ?? 0;
    let best = reach + 1;
    for (const t of tokens) if ((best = Math.min(best, reach ? osaDistance(w, t, reach) : t === w ? 0 : 1)) === 0) break;
    if (best > reach) return null;
    sum += best;
  }
  return sum;
}

/** every unit below 0xFF: the segment holds it a byte a unit, so the typo walk's distances are the word's own */
function latin(word: string): boolean {
  for (let i = 0; i < word.length; i++) if (word.charCodeAt(i) >= 0xff) return false;
  return true;
}

/** Plan 446: a span's words as the index folds names (apostrophes dropped, split where names split), once each. */
function spanWords(span: string): string[] {
  const words = fold(span.replace(/['’]/g, "")).split(NAME_SPLIT).filter(Boolean);
  return [...new Set(words.map((w) => (w.length > MAX_TOKEN ? w.slice(0, MAX_TOKEN) : w)))];
}

/** plan 287: the per-account dates' pool starts this big (doubles) and doubles; it's packed again when half is garbage */
const POOL_START = 2048;

export interface ContactIndexOptions {
  caps?: ContactCaps;
  /** clamps dates in the future (a broken Date header must not outrank everything forever) */
  now?: () => number;
}

let slowForTests = 0;
/** The perf suite's injected-regression twin for the build: busy work per applied message (ms). */
export function setContactsSlowdownForTests(ms: number): void {
  slowForTests = ms;
}

let scanForTests = false;
/** The perf suite's injected-regression twin: answers by tokenizing every contact (same results, linear cost). */
export function setContactsScanForTests(on: boolean): void {
  scanForTests = on;
}

/**
 * A name kept searchable beside the shown one; `self`: they gave it themselves (their own From). Plan 446: `in`, the
 * accounts (bits) it was seen in live mail; `live`, that it was (`in` is 0 when only in accounts past the 32).
 */
interface AltName { name: string; w: number; self: boolean; in: number; live: boolean }

/** One of the user's own addresses and what its account calls it (the From Terno writes). */
export interface OwnAddress { email: string; name: string }

/** The per-contact typed arrays, grown and compacted together. */
const F64 = ["sent", "recv", "last", "key", "best"] as const;
const F32 = ["nameW"] as const;
const U32 = ["accounts", "sentIn", "liveIn", "nameIn", "lastAt", "m3", "m2", "m1", "mw", "stamp"] as const;
const U8 = ["flags", "bcls", "lastN"] as const;
const PER_CONTACT = F64.length * 8 + F32.length * 4 + U32.length * 4 + U8.length;

export class ContactIndex {
  private n = 0;
  private live = 0;
  private emails: string[] = [];
  private names: string[] = [];
  private readonly alts = new Map<number, AltName[]>();
  private sent = new Float64Array(0);
  private recv = new Float64Array(0);
  private last = new Float64Array(0);
  /** how much each contact's shown name was used (it only chooses names) */
  private nameW = new Float32Array(0);
  /** the ranking key without the query's own factors: tier × (3·sent + recv) × penalty */
  private key = new Float64Array(0);
  private best = new Float64Array(0);
  private accounts = new Uint32Array(0);
  /** plan 287: the accounts (bits, as `accounts`) you wrote to each contact from */
  private sentIn = new Uint32Array(0);
  /** plan 446: the accounts (bits) each address was seen in live mail (not Spam, not Trash): Ask's lookup's evidence */
  private liveIn = new Uint32Array(0);
  /** plan 446: the same for each shown name (an alternate's is on it) */
  private nameIn = new Uint32Array(0);
  /** first characters of a contact's tokens, by class (3, 2, 1) and of its one-character tokens */
  private m3 = new Uint32Array(0);
  private m2 = new Uint32Array(0);
  private m1 = new Uint32Array(0);
  private mw = new Uint32Array(0);
  private stamp = new Uint32Array(0);
  private flags = new Uint8Array(0);
  /** per query: the best class a contact matched through, +4 when a term was one of its whole tokens */
  private bcls = new Uint8Array(0);
  private byEmail = new Map<string, number>();
  private readonly accountBits = new Map<number, number>();
  private main: Segment = EMPTY_SEGMENT;
  /** a delta being merged into a new main segment (it answers until the swap) */
  private merging: Delta | null = null;
  private delta: Delta = emptyDelta();
  private deltaChars = 0;
  /** tokens collected while building, sorted once at the end */
  private bulk: Delta | null = null;
  private bulkChars = 0;
  private gen = 0;
  private own = new Set<string>();
  /** plan 228: the accounts' own names, by address: what an own address is called, whatever others call it */
  private ownNames = new Map<string, string>();
  private readonly seen = new Bitset();
  /** bytes held in emails, names and alternates (kept as they change: allocatedBytes is O(1)) */
  private stringsHeld = 0;
  /** bumped by any score change: the short-query cache is valid for one version */
  private version = 0;
  private readonly shortCache = new Map<string, { version: number; ids: number[] }>();
  /** plan 281: the written-to contacts, best first, for one version of the scores */
  private readonly writtenCache = new Map<string, { version: number; max: number; ids: number[]; entries: PersonEntry[] }>();
  /**
   * Plan 287: the last message's date in each account, only for contacts seen in two accounts or more (for the rest,
   * `last` is their one account's): pairs of an account's bit number and its date, each contact's together in one shared
   * pool (`lastAt`: where they start, +1, 0 for none; `lastN`: how many). A contact that gains an account moves its pairs
   * to the pool's end; what it leaves (and what evicted contacts held) is garbage, packed away when it's half the pool.
   */
  private lastAt = new Uint32Array(0);
  private lastN = new Uint8Array(0);
  private pool = new Float64Array(0);
  /** doubles written to the pool, and of them the live contacts' */
  private poolUsed = 0;
  private poolLive = 0;
  private ownCache: { version: number; emails: string[] } | null = null;
  private frozen = false;
  readonly caps: ContactCaps;
  private readonly now: () => number;
  revision: Revision | null = null;
  /** applied since the last snapshot */
  changes = 0;

  constructor(o: ContactIndexOptions = {}) {
    this.caps = o.caps ?? DESKTOP_CONTACT_CAPS;
    this.now = o.now ?? (() => Date.now());
  }

  get size(): number {
    return this.live;
  }

  /** Plan 281: changes with any score, name or flag: what's built from the index (People's grouping) is stale when it does. */
  get scoreVersion(): number {
    return this.version;
  }

  /** Contacts that were evicted, still holding ids. */
  get dead(): number {
    return this.n - this.live;
  }

  /** tokens waiting in the delta (tests: it stays near its merge threshold) */
  get deltaSize(): number {
    return this.delta.tok.length;
  }

  get building(): boolean {
    return this.bulk !== null;
  }

  /** Past the build's memory peak: known contacts keep counting, new addresses are skipped. */
  freeze(): void {
    this.frozen = true;
  }

  thaw(): void {
    this.frozen = false;
  }

  /** Every per-contact array at `capacity` (at least `n`), contents kept. */
  private resize(capacity: number): void {
    const self = this as unknown as Record<string, Float64Array | Float32Array | Uint32Array | Uint8Array>;
    for (const names of [F64, F32, U32, U8]) {
      for (const name of names) {
        const a = self[name]!;
        if (a.length === capacity) continue;
        const next = new (a.constructor as new (n: number) => typeof a)(capacity);
        next.set(a.length > capacity ? a.subarray(0, capacity) : a);
        self[name] = next;
      }
    }
  }

  /** Starts a build: tokens are collected unsorted and sorted once by finishBuild. */
  beginBuild(from: Revision): void {
    this.bulk = emptyDelta();
    this.bulkChars = 0;
    this.revision = from;
  }

  async finishBuild(clock: SliceClock): Promise<void> {
    const b = this.bulk;
    if (!b) return;
    const order = new Int32Array(b.tok.length);
    for (let i = 0; i < order.length; i++) order[i] = i;
    const sorted = await sortSliced(order, (x, y) => b.tok[x]! < b.tok[y]!, clock);
    const count = sorted.length;
    let total = 0;
    // sorted order reads the tokens at random (cache misses): a tick every few thousand
    for (let k = 0; k < count; k++) {
      total += encodedLength(b.tok[sorted[k]!]!);
      if ((k & 4095) === 0) await clock.tick();
    }
    const seg: Segment = { chars: new Uint8Array(total), start: new Uint32Array(count), len: new Uint8Array(count), ids: new Int32Array(count), cls: new Uint8Array(count), count };
    let at = 0;
    for (let k = 0; k < count; k++) {
      const x = sorted[k]!;
      seg.start[k] = at;
      const n = writeEncoded(b.tok[x]!, seg.chars, at);
      seg.len[k] = n;
      at += n;
      seg.ids[k] = b.id[x]!;
      seg.cls[k] = b.cls[x]!;
      if ((k & 4095) === 0) await clock.tick();
    }
    this.main = seg;
    this.bulk = null;
    this.bulkChars = 0;
    // the growth slack goes
    this.resize(Math.max(this.n, 16));
    this.version++;
  }

  /** The user's own addresses (accounts) and their names: never suggested unless typed in full, and then by that name. */
  setOwn(addresses: Iterable<OwnAddress>): void {
    const next = new Set<string>();
    const names = new Map<string, string>();
    for (const a of addresses) {
      const e = normalizeEmail(a.email);
      if (!e) continue;
      next.add(e);
      // the account's own choice: "John" for john@… is a name here (Codex review), the address itself isn't
      const name = tidyName(a.name);
      if (name && !name.includes("@")) names.set(e, name);
    }
    for (const e of next) {
      const id = this.byEmail.get(e);
      if (id !== undefined) this.flags[id]! |= OWN;
    }
    this.own = next;
    this.ownNames = names;
    this.version++;
  }

  /** A bit per account, collision-free for the first 32 accounts seen (later ones get no boost). */
  private accountBit(accountId: number, assign: boolean): number {
    let b = this.accountBits.get(accountId);
    if (b === undefined) {
      if (!assign || this.accountBits.size >= 32) return 0;
      b = this.accountBits.size;
      this.accountBits.set(accountId, b);
    }
    return (1 << b) >>> 0;
  }

  /** Plan 287: the accounts' bits, together (0: none of them has one, so nothing is in them). */
  private accountMask(accounts: readonly number[]): number {
    let mask = 0;
    for (const a of accounts) mask = (mask | this.accountBit(a, false)) >>> 0;
    return mask;
  }

  /**
   * Plan 287: a message at `t` in the account of `bit`: its pair, once the contact is in two accounts (the first account's
   * pair starts at the contact's last date, all of it that account's until now). Called before `last` and `accounts` move.
   */
  private noteLastIn(id: number, bit: number, t: number): void {
    const b = 31 - Math.clz32(bit);
    let n = this.lastN[id]!;
    if (n === 0) {
      const had = this.accounts[id]!;
      if (!(had & ~bit)) return;
      const bits: number[] = [];
      for (let x = 0; x < 32; x++) if (had & ((1 << x) >>> 0)) bits.push(x);
      const at = this.poolAlloc(bits.length);
      bits.forEach((x, i) => {
        this.pool[at + 2 * i] = x;
        this.pool[at + 2 * i + 1] = this.last[id]!;
      });
      this.lastAt[id] = at + 1;
      this.lastN[id] = n = bits.length;
    }
    const at = this.lastAt[id]! - 1;
    for (let i = 0; i < n; i++) {
      if (this.pool[at + 2 * i] !== b) continue;
      if (t > this.pool[at + 2 * i + 1]!) this.pool[at + 2 * i + 1] = t;
      return;
    }
    // a new account: its pairs move to the pool's end with one more (a pack on the way moves them first, so where they
    // are is read after); what they leave is garbage
    const to = this.poolAlloc(n + 1);
    const from = this.lastAt[id]! - 1;
    this.pool.copyWithin(to, from, from + 2 * n);
    this.pool[to + 2 * n] = b;
    this.pool[to + 2 * n + 1] = t;
    this.poolLive -= 2 * n;
    this.lastAt[id] = to + 1;
    this.lastN[id] = n + 1;
  }

  /** Room for `pairs` pairs at the pool's end (packed first when half of it is garbage, else grown); counted as live. */
  private poolAlloc(pairs: number): number {
    const want = 2 * pairs;
    // grown in steps of an eighth (never doubled: unused room counts against the index's cap), every pair where it was,
    // so adding a message never walks the contacts; the garbage is packed away by compaction, in slices
    if (this.poolUsed + want > this.pool.length) {
      const next = new Float64Array(Math.max(this.poolUsed + want, this.pool.length + Math.max(POOL_START, this.pool.length >> 3)));
      next.set(this.pool.subarray(0, this.poolUsed));
      this.pool = next;
    }
    const at = this.poolUsed;
    this.poolUsed += want;
    this.poolLive += want;
    return at;
  }

  /** Plan 287: a contact evicted: its per-account dates are garbage at once (packed away with the rest). */
  private forgetLastBy(id: number): void {
    const k = this.lastN[id]!;
    if (!k) return;
    this.poolLive -= 2 * k;
    this.lastN[id] = 0;
    this.lastAt[id] = 0;
  }

  /** Plan 287: the newest message with a contact in the accounts of `mask` (0: in any), 0 when none was there. */
  private lastIn(id: number, mask: number): number {
    if (!mask) return this.last[id]!;
    const had = this.accounts[id]!;
    if (!(had & mask)) return 0;
    if (!(had & ~mask)) return this.last[id]!;
    const k = this.lastN[id]!;
    if (!k) return this.last[id]!;
    const at = this.lastAt[id]! - 1;
    let best = 0;
    for (let i = 0; i < k; i++) if (mask & ((1 << this.pool[at + 2 * i]!) >>> 0) && this.pool[at + 2 * i + 1]! > best) best = this.pool[at + 2 * i + 1]!;
    return best;
  }

  /** Plan 287 (tests, the perf gate): how many contacts hold per-account dates, and the pool's bytes. */
  perAccountDates(): { contacts: number; bytes: number } {
    let contacts = 0;
    for (let id = 0; id < this.n; id++) if (this.lastN[id]) contacts++;
    return { contacts, bytes: this.pool.byteLength };
  }

  /**
   * Plan 287: who's in a scope (`keep` null: everyone), and the mask its dates are read in. `written`: Everyone's form, the
   * accounts you wrote to them from; else any account they were seen in (the search finds anyone there).
   */
  private scopeOf(scope: PeopleScope | undefined, written = false): { keep: ((id: number) => boolean) | null; mask: number; key: string } {
    const accounts = scope?.accounts?.length ? scope.accounts : null;
    const since = scope?.since ?? 0;
    const until = scope?.until ?? 0;
    if (!accounts && !since && !until) return { keep: null, mask: 0, key: "" };
    const mask = accounts ? this.accountMask(accounts) : 0;
    // chosen accounts none of which the index has seen: nobody is in them
    if (accounts && !mask) return { keep: () => false, mask, key: `none|${since}|${until}` };
    const seenIn = written ? this.sentIn : this.accounts;
    const dated = (id: number) => {
      if (!since && !until) return true;
      const last = this.lastIn(id, mask);
      return (!since || last >= since) && (!until || last <= until);
    };
    const keep = (id: number) => (!mask || (seenIn[id]! & mask) !== 0) && dated(id);
    return { keep, mask, key: `${mask}|${since}|${until}` };
  }

  /** Senders of mail marked as spam after it was counted: not suggested unless you've written to them. */
  markSpam(emails: Iterable<string>): void {
    for (const e of emails) {
      const n = normalizeEmail(e);
      const id = n === null ? undefined : this.byEmail.get(n);
      if (id !== undefined && !(this.flags[id]! & SPAM)) {
        this.flags[id]! |= SPAM;
        this.version++;
      }
    }
  }

  /** A message the store no longer has: its id may come back for another message (contributions stay). */
  forget(id: number): void {
    this.seen.clear(id);
  }

  /** Applies one message's headers once (an id served again is skipped). */
  add(m: ContactMessage): void {
    if (this.seen.has(m.id)) return;
    this.seen.set(m.id);
    this.changes++;
    if (slowForTests) for (const end = performance.now() + slowForTests; performance.now() < end; );
    if (m.spam || m.draft) return;
    // plan 446: mail in Trash still counts for recipients, but only live mail is evidence for Ask's lookup (judged when
    // it's counted: mail moved to or from Trash later isn't served again by every engine)
    const live = !m.trash;
    const t = Math.min(m.date, this.now() + DAY);
    const w = weightAt(t);
    const bit = this.accountBit(m.accountId, true);
    if (m.sent) {
      // whoever sent it is one of us (an alias, an old address), by the name we sent it under (plan 228); never anyone
      // Ask's lookup names, so no evidence (plan 446)
      const me = normalizeEmail(m.from.email);
      if (me) {
        const id = this.byEmail.get(me) ?? (this.frozen ? undefined : this.create(me, "", 0, false, bit, false));
        if (id !== undefined) {
          this.flags[id]! |= OWN;
          const name = cleanName(m.from.name, me);
          if (name) this.addName(id, name, w, true, bit, false);
        }
      }
      for (const list of [m.to, m.cc, m.bcc]) for (const a of list) this.touch(a, w, t, bit, live, true, 1);
    } else {
      // new mail from them that isn't spam: whatever was marked before, they write real mail too
      const from = normalizeEmail(m.from.email);
      const known = from === null ? undefined : this.byEmail.get(from);
      if (known !== undefined) this.flags[known]! &= ~SPAM;
      // plan 228: the name in their own From is the one they chose; To and Cc are names others gave
      this.touch(m.from, w, t, bit, live, false, 1, true);
      const sender = from === null ? undefined : this.byEmail.get(from);
      if (sender !== undefined) this.flags[sender]! |= SENDER;
      for (const list of [m.to, m.cc]) for (const a of list) this.touch(a, w, t, bit, live, false, CO_RECIPIENT);
    }
  }

  /** Plan 446: the address seen in live mail of the account of `bit` (0: one past the 32). */
  private seenLive(id: number, bit: number): void {
    this.liveIn[id] = (this.liveIn[id]! | bit) >>> 0;
    this.flags[id]! |= LIVE;
  }

  /** Plan 446: the shown name, as `seenLive`. */
  private nameSeenLive(id: number, bit: number): void {
    this.nameIn[id] = (this.nameIn[id]! | bit) >>> 0;
    this.flags[id]! |= NAME_LIVE;
  }

  private rekey(id: number): void {
    const base = (SENT_WEIGHT * this.sent[id]! + this.recv[id]!) * (this.flags[id]! & AUTOMATED ? AUTOMATED_PENALTY : 1);
    this.key[id] = this.sent[id]! > 0 ? base * TIER : base;
  }

  private touch(a: Address, w: number, t: number, bit: number, live: boolean, sent: boolean, share: number, self = false): void {
    const email = normalizeEmail(a.email);
    if (!email) return;
    const name = cleanName(a.name, email);
    let id = this.byEmail.get(email);
    if (id === undefined) {
      if (this.frozen) return;
      id = this.create(email, name, w, self, bit, live);
    } else if (name) this.addName(id, name, w, self, bit, live);
    if (live) this.seenLive(id, bit);
    if (sent) {
      this.sent[id]! += w * share;
      this.sentIn[id]! |= bit;
    } else this.recv[id]! += w * share;
    if (bit) this.noteLastIn(id, bit, t);
    if (t > this.last[id]!) this.last[id] = t;
    this.accounts[id]! |= bit;
    this.rekey(id);
    this.version++;
  }

  private create(email: string, name: string, w: number, self: boolean, bit: number, live: boolean): number {
    const id = this.n++;
    if (this.n > this.sent.length) this.resize(Math.max(64, this.sent.length * 2));
    this.emails[id] = email;
    this.names[id] = name;
    this.nameW[id] = name ? w : 0;
    this.stringsHeld += stringBytes(email) + stringBytes(name);
    this.byEmail.set(email, id);
    this.live++;
    let flags = 0;
    if (this.own.has(email)) flags |= OWN;
    if (AUTOMATED_LOCAL.test(email.slice(0, email.lastIndexOf("@")))) flags |= AUTOMATED;
    if (name && self) flags |= NAMED;
    if (name && live) flags |= NAME_LIVE;
    this.flags[id] = flags;
    this.liveIn[id] = 0;
    this.nameIn[id] = name && live ? bit : 0;
    const tokens = addressTokens(email);
    if (name) nameTokens(name, tokens);
    this.indexTokens(id, tokens);
    return id;
  }

  /**
   * Counts a name for a contact: up to two others stay searchable beside the shown one. Plan 228: a name they gave
   * themselves (`self`: their own From) is shown over any name others gave them (To, Cc), and up to two of each kind
   * are kept. Once they use a name themselves, it's their spelling, and only their own uses of it count. Plan 446: any
   * use in live mail is evidence of the name in that account, whoever gave it.
   */
  private addName(id: number, name: string, w: number, self: boolean, bit: number, live: boolean): void {
    const shown = this.names[id]!;
    const named = (this.flags[id]! & NAMED) !== 0;
    if (!shown) {
      this.stringsHeld += stringBytes(name) - stringBytes("");
      this.names[id] = name;
      this.nameW[id] = w;
      if (self) this.flags[id]! |= NAMED;
      this.nameIn[id] = 0;
      this.flags[id]! &= ~NAME_LIVE;
      if (live) this.nameSeenLive(id, bit);
      this.indexTokens(id, nameTokens(name));
      return;
    }
    const key = fold(name);
    if (key === fold(shown)) {
      if (live) this.nameSeenLive(id, bit);
      if (self && !named) {
        this.stringsHeld += stringBytes(name) - stringBytes(shown);
        this.respelled(id, shown, name);
        this.names[id] = name;
        this.nameW[id] = w;
        this.flags[id]! |= NAMED;
      } else if (self || !named) this.nameW[id]! += w;
      return;
    }
    let alts = this.alts.get(id);
    let alt = alts?.find((a) => fold(a.name) === key);
    if (!alt) {
      // a kind's two, and never more in all (a name others gave that became their own keeps its place: Codex review)
      if (alts && (alts.length >= MAX_ALTS || alts.filter((a) => a.self === self).length >= MAX_NAMES - 1)) return;
      if (!alts) this.alts.set(id, (alts = []));
      alts.push((alt = { name, w, self, in: live ? bit : 0, live }));
      this.stringsHeld += stringBytes(name) + MAP_ENTRY / 2;
      this.indexTokens(id, nameTokens(name));
    } else {
      if (self && !alt.self) {
        this.stringsHeld += stringBytes(name) - stringBytes(alt.name);
        this.respelled(id, alt.name, name);
        Object.assign(alt, { name, w, self });
      } else if (self || !alt.self) alt.w += w;
      if (live) {
        alt.in = (alt.in | bit) >>> 0;
        alt.live = true;
      }
    }
    // it outranks the shown one: it becomes the shown one (both are indexed already), its evidence with it
    if (alt.self === named ? alt.w > this.nameW[id]! : alt.self) {
      const shownW = this.nameW[id]!;
      const shownIn = this.nameIn[id]!;
      const shownLive = (this.flags[id]! & NAME_LIVE) !== 0;
      this.names[id] = alt.name;
      this.nameW[id] = alt.w;
      if (alt.self) this.flags[id]! |= NAMED;
      this.nameIn[id] = alt.in;
      if (alt.live) this.flags[id]! |= NAME_LIVE;
      else this.flags[id]! &= ~NAME_LIVE;
      alt.name = shown;
      alt.w = shownW;
      alt.self = named;
      alt.in = shownIn;
      alt.live = shownLive;
    }
  }

  /** A name now spelled their way: its tokens the old spelling didn't have (O＇Brien and O'Brien fold alike, split apart). */
  private respelled(id: number, before: string, after: string): void {
    const old = nameTokens(before);
    const added: Tokens = new Map([...nameTokens(after)].filter(([t, c]) => (old.get(t) ?? 0) < c));
    if (added.size) this.indexTokens(id, added);
  }

  private mask(id: number, tok: string, cls: number): void {
    const bit = initialBit(tok.charCodeAt(0));
    if (cls === 3) this.m3[id]! |= bit;
    else if (cls === 2) this.m2[id]! |= bit;
    else this.m1[id]! |= bit;
    if (tok.length === 1) this.mw[id]! |= bit;
  }

  private indexTokens(id: number, tokens: Tokens): void {
    for (const [tok, cls] of tokens) this.mask(id, tok, cls);
    if (this.bulk) {
      for (const [tok, cls] of tokens) {
        this.bulk.tok.push(tok);
        this.bulk.id.push(id);
        this.bulk.cls.push(cls);
        this.bulkChars += tok.length;
      }
      return;
    }
    const d = this.delta;
    for (const [tok, cls] of tokens) {
      let lo = 0;
      let hi = d.tok.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (d.tok[mid]! < tok) lo = mid + 1;
        else hi = mid;
      }
      d.tok.splice(lo, 0, tok);
      d.id.splice(lo, 0, id);
      d.cls.splice(lo, 0, cls);
      this.deltaChars += tok.length;
    }
  }

  /** The delta is large enough to be merged (the service does it in slices). */
  needsMerge(): boolean {
    return this.delta.tok.length >= DELTA_MAX && this.merging === null && this.bulk === null;
  }

  /** Merges the delta into a new main segment in slices; queries see the old one meanwhile. Dead contacts' tokens go. */
  async merge(clock: SliceClock): Promise<void> {
    if (this.merging || this.bulk) return;
    const taking = this.delta;
    const main = this.main;
    this.merging = taking;
    this.delta = emptyDelta();
    const takenChars = this.deltaChars;
    this.deltaChars = 0;
    try {
      const flags = this.flags;
      let count = 0;
      let total = 0;
      for (let i = 0; i < main.count; i++) {
        if (flags[main.ids[i]!]! & DEAD) continue;
        count++;
        total += main.len[i]!;
      }
      const encoded = taking.tok.map(encodeString);
      for (let j = 0; j < taking.tok.length; j++) {
        if (flags[taking.id[j]!]! & DEAD) continue;
        count++;
        total += encoded[j]!.length;
      }
      const out: Segment = { chars: new Uint8Array(total), start: new Uint32Array(count), len: new Uint8Array(count), ids: new Int32Array(count), cls: new Uint8Array(count), count };
      let i = 0;
      let j = 0;
      let k = 0;
      let at = 0;
      if (this.live === this.n) {
        // nobody evicted (the usual case): the main entries between two delta tokens are copied as blocks
        while (j <= taking.tok.length) {
          // the run of main entries up to (and with) those equal to the next delta token
          let r = main.count;
          if (j < taking.tok.length) {
            let lo = i;
            let hi = main.count;
            const e = encoded[j]!;
            while (lo < hi) {
              const mid = (lo + hi) >>> 1;
              if (cmpEntry(main, mid, e) <= 0) lo = mid + 1;
              else hi = mid;
            }
            r = lo;
          }
          if (r > i) {
            const from = main.start[i]!;
            const to = main.start[r - 1]! + main.len[r - 1]!;
            out.chars.set(main.chars.subarray(from, to), at);
            const shift = at - from;
            for (let x = i; x < r; x++) out.start[k + x - i] = main.start[x]! + shift;
            out.len.set(main.len.subarray(i, r), k);
            out.ids.set(main.ids.subarray(i, r), k);
            out.cls.set(main.cls.subarray(i, r), k);
            k += r - i;
            at += to - from;
            i = r;
          }
          if (j === taking.tok.length) break;
          const e = encoded[j]!;
          out.chars.set(e, at);
          out.start[k] = at;
          out.len[k] = e.length;
          out.ids[k] = taking.id[j]!;
          out.cls[k] = taking.cls[j]!;
          at += e.length;
          k++;
          j++;
          if ((j & 255) === 0) await clock.tick();
        }
        this.main = out;
        return;
      }
      while (i < main.count || j < taking.tok.length) {
        if (j >= taking.tok.length || (i < main.count && cmpEntry(main, i, encoded[j]!) <= 0)) {
          const id = main.ids[i]!;
          if (!(flags[id]! & DEAD)) {
            const from = main.start[i]!;
            const len = main.len[i]!;
            for (let c = 0; c < len; c++) out.chars[at + c] = main.chars[from + c]!;
            out.start[k] = at;
            out.len[k] = len;
            out.ids[k] = id;
            out.cls[k] = main.cls[i]!;
            at += len;
            k++;
          }
          i++;
        } else {
          const id = taking.id[j]!;
          if (!(flags[id]! & DEAD)) {
            const e = encoded[j]!;
            out.chars.set(e, at);
            out.start[k] = at;
            out.len[k] = e.length;
            out.ids[k] = id;
            out.cls[k] = taking.cls[j]!;
            at += e.length;
            k++;
          }
          j++;
        }
        if (((i + j) & 16383) === 0) await clock.tick();
      }
      this.main = out;
    } catch (error) {
      // the delta goes back: nothing is lost
      for (let x = 0; x < taking.tok.length; x++) this.indexTokens(taking.id[x]!, new Map([[taking.tok[x]!, taking.cls[x]!]]));
      void takenChars;
      throw error;
    } finally {
      this.merging = null;
    }
  }

  /** The best `limit` contacts for what is typed (none for nothing typed). */
  suggest(query: string, o: SuggestOptions = {}): ContactHit[] {
    return this.matching(query, o, Math.max(1, Math.min(o.limit ?? 6, 20))).map((id) => this.hit(id));
  }

  /**
   * Plan 281: People's search: suggest's matching and ranking (names, initials, addresses, domains), never the user's own
   * addresses, at most `limit` (200: People asks for more than it shows, and leaves out who isn't a person).
   */
  people(query: string, limit = 50, scope?: PeopleScope): PersonEntry[] {
    const max = Math.max(1, Math.min(limit, 200));
    // plan 287: within People's filter, inside the walk (a narrow filter still fills its hits)
    const { keep, mask } = this.scopeOf(scope);
    const ids = this.matching(query, { exclude: this.own }, max, keep).filter((id) => !(this.flags[id]! & OWN));
    // a piece of an address ("acme.studio", "gmail", "@proton"): whoever's address holds it, best first, after the prefix
    // matches (a common provider's name isn't a token, and a domain with its dot is two)
    const piece = query.trim().toLowerCase();
    if (ids.length < max && piece.length >= 3 && !/\s/.test(piece) && /[.@]|^[a-z0-9-]+$/.test(piece)) {
      const seen = new Set(ids);
      const more: number[] = [];
      for (let id = 0; id < this.n; id++) if (!seen.has(id) && !(this.flags[id]! & (OWN | DEAD)) && this.emails[id]!.includes(piece) && (!keep || keep(id))) more.push(id);
      more.sort((a, b) => this.key[b]! - this.key[a]! || this.last[b]! - this.last[a]! || a - b);
      ids.push(...more.slice(0, max - ids.length));
    }
    return ids.map((id) => this.entry(id, mask));
  }

  /**
   * Plan 281: People's Everyone: those you've written to, not your own, best first (how much and how recently you wrote,
   * then they did), at most `max`. Sorted once per version of the scores.
   */
  written(max: number, scope?: PeopleScope): readonly PersonEntry[] {
    // plan 287: within People's filter, before the cut (the best `max` of those in it); a few filters kept per version
    const { keep, mask, key } = this.scopeOf(scope, true);
    let cache = this.writtenCache.get(key);
    if (cache?.version !== this.version || cache.max < max) {
      cache = { version: this.version, max, ids: this.topWritten(max, keep), entries: [] };
      this.writtenCache.delete(key);
      this.writtenCache.set(key, cache);
      for (const [k, c] of this.writtenCache) if (c.version !== this.version || this.writtenCache.size > WRITTEN_CACHED) this.writtenCache.delete(k);
    }
    // the entries are made once per version, as far as asked
    for (let i = cache.entries.length; i < Math.min(max, cache.ids.length); i++) cache.entries.push(this.entry(cache.ids[i]!, mask));
    return max >= cache.entries.length ? cache.entries : cache.entries.slice(0, Math.max(0, max));
  }

  /**
   * The best `k` of those you've written to, in order. Only the top is sorted by the full rule: the scores' cut is found by a
   * typed-array sort (native, no comparator), so a big index sorts a few thousand, never every one written to.
   */
  private topWritten(k: number, keep: ((id: number) => boolean) | null): number[] {
    const ids: number[] = [];
    for (let id = 0; id < this.n; id++) if (this.sent[id]! > 0 && !(this.flags[id]! & (OWN | DEAD)) && (!keep || keep(id))) ids.push(id);
    const order = (a: number, b: number) => this.key[b]! - this.key[a]! || this.last[b]! - this.last[a]! || a - b;
    if (ids.length <= k) return ids.sort(order);
    const keys = new Float64Array(ids.length);
    for (let i = 0; i < ids.length; i++) keys[i] = this.key[ids[i]!]!;
    keys.sort();
    const cut = keys[ids.length - k]!;
    // above the cut, and at it (ties are ordered by the full rule before they're cut)
    return ids.filter((id) => this.key[id]! >= cut).sort(order).slice(0, k);
  }

  /** Plan 281: every address you've sent from (the accounts' and their aliases), as the index has them; once per version. */
  ownEmails(): readonly string[] {
    if (this.ownCache?.version !== this.version) {
      const emails: string[] = [];
      for (let id = 0; id < this.n; id++) if (this.flags[id]! & OWN && !(this.flags[id]! & DEAD)) emails.push(this.emails[id]!);
      this.ownCache = { version: this.version, emails };
    }
    return this.ownCache.emails;
  }

  /** Plan 281: whether mail from this address was marked as spam since it was counted (People leaves them out). */
  spam(email: string): boolean {
    const key = normalizeEmail(email);
    const id = key === null ? undefined : this.byEmail.get(key);
    return id !== undefined && (this.flags[id]! & SPAM) !== 0;
  }

  /** Plan 281: what the index knows of one address (its name, last date, whether you've written to it), or null. */
  person(email: string): PersonEntry | null {
    const key = normalizeEmail(email);
    const id = key === null ? undefined : this.byEmail.get(key);
    return id === undefined || this.flags[id]! & DEAD ? null : this.entry(id);
  }

  private entry(id: number, mask = 0): PersonEntry {
    return { name: this.shownName(id), email: this.emails[id]!, last: this.lastIn(id, mask), written: this.sent[id]! > 0 };
  }

  /** Plan 287: an address's last message in some accounts (all of them when none are given), 0 when none or unknown. */
  lastWith(email: string, accounts?: readonly number[]): number | null {
    const key = normalizeEmail(email);
    const id = key === null ? undefined : this.byEmail.get(key);
    if (id === undefined || this.flags[id]! & DEAD) return null;
    if (!accounts?.length) return this.last[id]!;
    const mask = this.accountMask(accounts);
    return mask ? this.lastIn(id, mask) : 0;
  }

  /** The ids `suggest` and `people` rank for what is typed, best first. */
  private matching(query: string, o: SuggestOptions, limit: number, keep: ((id: number) => boolean) | null = null): number[] {
    const q = fold(query.trim()).slice(0, 320);
    if (!q) return [];
    const exclude = new Set<string>();
    for (const e of o.exclude ?? []) {
      const n = normalizeEmail(e);
      if (n) exclude.add(n);
    }
    const at = q.indexOf("@");
    const emailPrefix = at >= 0 ? q.replace(/\s+/g, "") : null;
    // an address query: its local part (or the domain's first label) finds contacts, the whole prefix narrows them
    const raw = emailPrefix === null ? q.split(TERM_SPLIT) : at > 0 ? [emailPrefix.slice(0, emailPrefix.indexOf("@"))] : [emailPrefix.slice(1).split(".")[0]!];
    const terms = raw
      .filter(Boolean)
      .slice(0, 6)
      .map((t) => (t.length > MAX_TOKEN ? t.slice(0, MAX_TOKEN) : t));
    if (terms.length === 0) return [];
    const bit = o.accountId === undefined ? 0 : this.accountBit(o.accountId, false);
    if (scanForTests) return this.scan(terms, emailPrefix, exclude, bit, limit, q, keep).map((h) => this.byEmail.get(h.email)!);
    // a 1–2 letter word matches a large share of everyone: its top contacts are kept until a score changes
    if (terms.length === 1 && terms[0]!.length <= 2 && emailPrefix === null) {
      const key = `${terms[0]}|${bit}`;
      let cached = this.shortCache.get(key);
      if (!cached || cached.version !== this.version) {
        cached = { version: this.version, ids: this.rank(terms, null, new Set(), bit, SHORT_CACHE, q) };
        this.shortCache.delete(key);
        this.shortCache.set(key, cached);
        if (this.shortCache.size > 256) this.shortCache.delete(this.shortCache.keys().next().value!);
      }
      const ids = cached.ids.filter((id) => !(this.flags[id]! & DEAD) && !exclude.has(this.emails[id]!) && (!keep || keep(id)));
      // complete when nothing was cut off, or enough is left after the exclusions
      if (ids.length >= limit || cached.ids.length < SHORT_CACHE) return ids.slice(0, limit);
    }
    return this.rank(terms, emailPrefix, exclude, bit, limit, q, keep);
  }

  private hit(id: number): ContactHit {
    return { name: this.shownName(id), email: this.emails[id]! };
  }

  /**
   * Plan 228: your own address is called what its account calls it, else what you sent from it as (an alias); never a
   * name others gave it (a To of theirs naming you after someone else).
   */
  private shownName(id: number): string {
    const f = this.flags[id]!;
    if (!(f & OWN)) return this.names[id]!;
    return this.ownNames.get(this.emails[id]!) ?? (f & NAMED ? this.names[id]! : "");
  }

  /**
   * Plan 133 §5.1: who has this exact word as a name or address token, best first. Not a prefix ranking: a word of a
   * sentence ("tom") either is someone's token or isn't, and `suggest` would answer "tomorrow" with Tomás. Entries are
   * sorted, so the exact ones open each range and the walk stops there.
   */
  resolveExact(token: string, o: { accountId?: number; limit?: number; excludeAccounts?: readonly number[] } = {}): ContactHit[] {
    const limit = Math.max(1, Math.min(o.limit ?? 8, 20));
    // "jean-luc" is two tokens here: the first says who
    const t = fold(token.trim()).split(TERM_SPLIT).find(Boolean)?.slice(0, MAX_TOKEN);
    if (!t) return [];
    const bytes = encodeString(t);
    const bit = o.accountId === undefined ? 0 : this.accountBit(o.accountId, false);
    // plan 211: someone known only through accounts the AI may not read isn't anyone's to name to it
    const off = (o.excludeAccounts ?? []).reduce((mask, id) => (mask | this.accountBit(id, false)) >>> 0, 0);
    const found = new Set<number>();
    const take = (id: number) => {
      const f = this.flags[id]!;
      if (f & DEAD || f & OWN || (f & SPAM && !(this.sent[id]! > 0))) return;
      const seen = this.accounts[id]!;
      if (off && seen & off && !((seen & ~off) >>> 0)) return;
      found.add(id);
    };
    const m = this.main;
    const [from, to] = segmentRange(m, bytes);
    for (let i = from; i < to && m.len[i] === bytes.length; i++) take(m.ids[i]!);
    for (const d of this.merging ? [this.merging, this.delta] : [this.delta]) {
      const [lo, hi] = deltaRange(d, t);
      for (let i = lo; i < hi; i++) if (d.tok[i]!.length === t.length) take(d.id[i]!);
    }
    return [...found]
      .map((id) => ({ id, score: this.key[id]! * (bit && this.accounts[id]! & bit ? SAME_ACCOUNT : 1) }))
      .sort((a, b) => b.score - a.score || this.last[b.id]! - this.last[a.id]! || a.id - b.id)
      .slice(0, limit)
      .map((x) => this.hit(x.id));
  }

  /**
   * Plan 446: everyone a span names, for Ask's tasks. A whole address names that address only. Otherwise each word of the
   * span must be one of a person's own tokens (a name word, the address's local part or a piece of it), never initials
   * or a domain's label ("acme" isn't everyone at acme.com). Nothing is cut: every match comes back. When nobody matches,
   * `suggested` holds those every word reaches within `typoReach` edits (shorter words exactly), so "sam estrein" finds
   * Sam Esterin, each address apart. Never the user's own addresses, someone only seen in spam, or anyone outside the
   * scope or known only through accounts the AI may not read. Only evidence counts: a word matches through the address
   * or a name only when that was seen in live mail (not Spam, not Trash) of an account the lookup may read, and the name
   * shown is one so seen ("" when none was).
   */
  lookupPeople(span: string, o: LookupPeopleOptions = {}): PeopleLookup {
    const bits = (accounts: readonly number[]) => accounts.map((a) => this.accountBit(a, false));
    // past 32 accounts a new one gets no bit: who was seen in it can't be told apart
    const full = this.accountBits.size >= 32;
    const offBits = bits(o.excludeAccounts ?? []);
    const off = offBits.reduce((m, b) => (m | b) >>> 0, 0);
    const offUnknown = full && offBits.includes(0);
    const scopeBits = o.accounts ? bits(o.accounts) : null;
    const scope = scopeBits ? scopeBits.reduce((m, b) => (m | b) >>> 0, 0) : null;
    const complete = !(full && (offUnknown || (scopeBits?.includes(0) ?? false)));
    /** the accounts the lookup may read, of these (bits of live evidence; 0 with `live`: only accounts past the 32) */
    const readable = (mask: number, live: boolean): boolean => {
      if (!live) return false;
      // within the scope, through an account the AI may read
      if (scope !== null) return (mask & scope & ~off) !== 0;
      // seen only in accounts past the 32: maybe only in one the AI may not read
      if (mask === 0) return !offUnknown;
      return (mask & ~off) !== 0;
    };
    const ok = (id: number) => {
      const f = this.flags[id]!;
      if (f & DEAD || f & OWN || (f & SPAM && !(this.sent[id]! > 0))) return false;
      return readable(this.liveIn[id]!, (f & LIVE) !== 0);
    };
    // the accounts a hit is said to be in
    const said = (scope ?? 0xffff_ffff) & ~off;
    const none: PeopleLookup = { exact: [], suggested: [], complete };
    const trimmed = span.trim();
    if (trimmed.includes("@")) {
      const email = normalizeEmail(trimmed);
      const id = email === null ? undefined : this.byEmail.get(email);
      return id !== undefined && ok(id) ? { ...none, exact: [this.personHit(id, this.readableNames(id, readable).names[0] ?? "", said)] } : none;
    }
    const words = spanWords(trimmed);
    if (!words.length) return none;
    const byRank = (a: number, b: number) => this.key[b]! - this.key[a]! || this.last[b]! - this.last[a]! || a - b;
    const reaches = words.map((w) => (latin(w) ? typoReach(w.length) : 0));
    /**
     * A candidate the index matched, with its edits: kept, and the name to show, when its evidence holds. Most have every
     * name readable, so the index's match stands; else its words are matched again against what is readable alone.
     */
    const check = (id: number, edits: number, typos: boolean): { id: number; edits: number; name: string } | null => {
      if (!ok(id)) return null;
      const r = this.readableNames(id, readable);
      if (r.all) return { id, edits, name: r.names[0] ?? "" };
      const again = matchWords(this.personalTokens(id, r.names), words, typos ? reaches : null);
      return again === null ? null : { id, edits: again, name: r.names[0] ?? "" };
    };
    const exactSets = words.map((w) => this.personalExact(w));
    const exact = intersect(exactSets)
      .map(([id]) => check(id, 0, false))
      .filter((x) => x !== null);
    if (exact.length) return { ...none, exact: exact.sort((a, b) => byRank(a.id, b.id)).map((x) => this.personHit(x.id, x.name, said)) };
    // nobody named exactly: who each word reaches with a typo (words too short to, exactly)
    if (!reaches.some(Boolean)) return none;
    const near = words.map((w, k) => (reaches[k] ? this.personalNear(w, reaches[k]!) : exactSets[k]!));
    const suggested = intersect(near)
      .map(([id, edits]) => check(id, edits, true))
      .filter((x) => x !== null)
      .sort((a, b) => a.edits - b.edits || byRank(a.id, b.id))
      .map((x) => this.personHit(x.id, x.name, said));
    return { ...none, suggested };
  }

  /**
   * Plan 446: a person's names the lookup may read (`readable` of where each was seen in live mail), the one to show
   * first (the shown name, else their own before names others gave, the most used first); `all`: every name is.
   */
  private readableNames(id: number, readable: (mask: number, live: boolean) => boolean): { all: boolean; names: string[] } {
    const shown = this.names[id]!;
    const alts = this.alts.get(id);
    const shownOk = !shown || readable(this.nameIn[id]!, (this.flags[id]! & NAME_LIVE) !== 0);
    if (shownOk && (!alts || alts.every((a) => readable(a.in, a.live)))) return { all: true, names: shown ? [shown, ...(alts ?? []).map((a) => a.name)] : [] };
    const others = (alts ?? []).filter((a) => readable(a.in, a.live)).sort((a, b) => Number(b.self) - Number(a.self) || b.w - a.w);
    return { all: false, names: [...(shown && shownOk ? [shown] : []), ...others.map((a) => a.name)] };
  }

  /** Plan 446: a person's own tokens (class 2 or 3) of their address and these names, the address's first piece too. */
  private personalTokens(id: number, names: readonly string[]): string[] {
    const email = this.emails[id]!;
    const tokens = addressTokens(email);
    const first = email.slice(0, email.lastIndexOf("@")).split(LOCAL_SPLIT).find(Boolean);
    if (first) addToken(tokens, first, PERSONAL_CLASS);
    for (const n of names) nameTokens(n, tokens);
    return [...tokens].filter(([, c]) => c >= PERSONAL_CLASS).map(([t]) => t);
  }

  /**
   * Plan 446: who has this exact word as a token of their own (class 2 or 3), main segment and delta. And whose
   * address's first piece it is ("sam" of sam.wu@…): a local part (the only class-3 token with LOCAL_SPLIT's
   * characters) that starts with the word and a delimiter.
   */
  private personalExact(word: string): Set<number> {
    const found = new Set<number>();
    const m = this.main;
    const deltas = this.merging ? [this.merging, this.delta] : [this.delta];
    const bytes = encodeString(word);
    const [from, to] = segmentRange(m, bytes);
    for (let i = from; i < to && m.len[i] === bytes.length; i++) if (m.cls[i]! >= PERSONAL_CLASS) found.add(m.ids[i]!);
    for (const d of deltas) {
      const [lo, hi] = deltaRange(d, word);
      for (let i = lo; i < hi; i++) if (d.tok[i]!.length === word.length && d.cls[i]! >= PERSONAL_CLASS) found.add(d.id[i]!);
    }
    for (const sep of LOCAL_DELIMITERS) {
      const piece = word + sep;
      const [a, b] = segmentRange(m, encodeString(piece));
      for (let i = a; i < b; i++) if (m.cls[i] === 3) found.add(m.ids[i]!);
      for (const d of deltas) {
        const [lo, hi] = deltaRange(d, piece);
        for (let i = lo; i < hi; i++) if (d.cls[i] === 3) found.add(d.id[i]!);
      }
    }
    return found;
  }

  /** Plan 446: who has a token of their own within `reach` edits of this word, with the fewest edits it took. */
  private personalNear(word: string, reach: number): Map<number, number> {
    const found = new Map<number, number>();
    const units = encodeString(word);
    for (const src of [segmentTokens(this.main), ...(this.merging ? [this.merging, this.delta] : [this.delta]).map(deltaTokens)]) {
      walkTypos(src, units, reach, (i, distance) => {
        if (src.cls(i) < PERSONAL_CLASS) return;
        const id = src.id(i);
        const had = found.get(id);
        if (had === undefined || distance < had) found.set(id, distance);
      });
    }
    return found;
  }

  /** Plan 446: a hit by the name given, with the accounts of `said` (bits) it was seen in live mail. */
  private personHit(id: number, name: string, said: number): PersonHit {
    const seen = this.liveIn[id]! & said;
    const accounts: number[] = [];
    for (const [account, b] of this.accountBits) if (seen & ((1 << b) >>> 0)) accounts.push(account);
    return { name, email: this.emails[id]!, accounts: accounts.sort((a, b) => a - b) };
  }

  /**
   * Plan 161: the best `score` among senders (someone mail you received was from) with this exact token, read as they
   * come, no ranking: at most `scan` of them, and done at `enough`. Never the user, nor someone only seen in spam.
   */
  bestSender(token: string, score: (hit: ContactHit) => number, o: { scan: number; enough: number }): number {
    const t = fold(token.trim()).split(TERM_SPLIT).find(Boolean)?.slice(0, MAX_TOKEN);
    if (!t) return 0;
    let best = 0;
    let read = 0;
    const seen = new Set<number>();
    // false: stop
    const take = (id: number): boolean => {
      if (seen.has(id)) return true;
      seen.add(id);
      const f = this.flags[id]!;
      if (f & DEAD || f & OWN || f & SPAM || !(f & SENDER)) return true;
      best = Math.max(best, score(this.hit(id)));
      return ++read < o.scan && best < o.enough;
    };
    const bytes = encodeString(t);
    const m = this.main;
    const [from, to] = segmentRange(m, bytes);
    for (let i = from; i < to && m.len[i] === bytes.length; i++) if (!take(m.ids[i]!)) return best;
    for (const d of this.merging ? [this.merging, this.delta] : [this.delta]) {
      const [lo, hi] = deltaRange(d, t);
      for (let i = lo; i < hi; i++) if (d.tok[i]!.length === t.length && !take(d.id[i]!)) return best;
    }
    return best;
  }

  /** A candidate's score, matched through a token of class `cls`; `whole`: a term is one of its whole tokens. */
  private score(id: number, cls: number, whole: boolean, bit: number): number {
    let s = this.key[id]! * CLASS_WEIGHT[cls]!;
    if (whole) s *= WHOLE_TOKEN;
    if (bit && this.accounts[id]! & bit) s *= SAME_ACCOUNT;
    return s;
  }

  /** a ranks above b: score (the tier is in it), then newest, then id */
  private before(a: number, sa: number, b: number, sb: number): boolean {
    if (sa !== sb) return sa > sb;
    const la = this.last[a]!;
    const lb = this.last[b]!;
    if (la !== lb) return la > lb;
    return a < b;
  }

  /**
   * Every term must prefix one of a contact's tokens. Terms of one letter in
   * a query of several are checked against each contact's first-letter masks
   * (walking "l" would visit a sixth of the index); the others are walked
   * from the smallest range up, a generation stamp per contact recording how
   * many it matched (`base + k`). In the last walk most entries are rejected
   * by one multiplication against the worst kept score. Nothing is allocated
   * per candidate.
   */
  private rank(terms: string[], emailPrefix: string | null, exclude: Set<string>, bit: number, limit: number, typed: string, keep: ((id: number) => boolean) | null = null): number[] {
    const masked: number[] = [];
    let walked = terms;
    if (terms.length > 1) {
      walked = [];
      for (const t of terms) {
        const b = t.length === 1 ? initialBit(t.charCodeAt(0)) : 0;
        // letters only: every digit shares one bit, so a digit is walked like any longer word
        if (b && b !== OTHER_BIT && b !== DIGIT_BIT) masked.push(b);
        else walked.push(t);
      }
      if (walked.length === 0) {
        walked = [terms[terms.length - 1]!];
        masked.pop();
      }
    }
    const W = walked.length;
    if (this.gen > 0xffff_0000) {
      this.stamp.fill(0);
      this.gen = 0;
    }
    const base = this.gen + 1;
    this.gen = base + W + 1;
    const matched = base + W;
    const done = base + W + 1;
    const ranges = walked.map((t) => {
      const bytes = encodeString(t);
      const m = segmentRange(this.main, bytes);
      const g = this.merging ? deltaRange(this.merging, t) : ([0, 0] as [number, number]);
      const d = deltaRange(this.delta, t);
      return { t, blen: bytes.length, m, g, d, size: m[1] - m[0] + g[1] - g[0] + d[1] - d[0] };
    });
    ranges.sort((x, y) => x.size - y.size);
    const top: number[] = [];
    const topScore: number[] = [];
    const { flags, stamp, bcls, key, m3, m2, m1, mw } = this;
    const boost = bit ? SAME_ACCOUNT : 1;
    let maskCls = 0;
    // the class and whole-token bonus the masked terms give a contact (0: a masked term doesn't match)
    const maskedClass = (id: number): number => {
      let cls = 0;
      let whole = 0;
      for (const b of masked) {
        const c = m3[id]! & b ? 3 : m2[id]! & b ? 2 : m1[id]! & b ? 1 : 0;
        if (!c) return 0;
        if (c > cls) cls = c;
        if (mw[id]! & b) whole = 4;
      }
      return cls | whole;
    };
    const consider = (id: number, b: number) => {
      const f = flags[id]!;
      if (f & DEAD) return;
      const email = this.emails[id]!;
      if (f & OWN && email !== typed) return;
      if (f & SPAM && !(this.sent[id]! > 0)) return;
      if (emailPrefix !== null && !email.startsWith(emailPrefix)) return;
      if (exclude.size && exclude.has(email)) return;
      if (keep && !keep(id)) return;
      const s = this.score(id, b & 3, (b & 4) !== 0, bit);
      if (stamp[id] === done) {
        // matched again through another token: keep the better
        if (s <= this.best[id]!) return;
        const at = top.indexOf(id);
        if (at >= 0) {
          top.splice(at, 1);
          topScore.splice(at, 1);
        }
      }
      stamp[id] = done;
      this.best[id] = s;
      if (top.length === limit && !this.before(id, s, top[limit - 1]!, topScore[limit - 1]!)) return;
      let k = top.length;
      if (k < limit) {
        top.push(id);
        topScore.push(s);
      } else k = limit - 1;
      while (k > 0 && this.before(id, s, top[k - 1]!, topScore[k - 1]!)) {
        top[k] = top[k - 1]!;
        topScore[k] = topScore[k - 1]!;
        k--;
      }
      top[k] = id;
      topScore[k] = s;
    };
    for (let k = 0; k < W; k++) {
      const r = ranges[k]!;
      const last = k === W - 1;
      const want = base + k;
      const tlen = r.t.length;
      const blen = r.blen;
      // `whole`: the entry is the term itself (main entries by encoded length, delta entries by string length)
      const visit = (id: number, cls: number, whole: boolean) => {
        // a stamp from an earlier query: this one starts at "matched no term"
        if (k === 0 && (stamp[id]! < base || stamp[id]! > done)) {
          stamp[id] = base;
          bcls[id] = 0;
        }
        const st = stamp[id]!;
        if (st === want) stamp[id] = want + 1;
        else if (st !== want + 1 && st !== done) return;
        // the best class over every term's matches, and whether some term was a whole token
        let b = Math.max(bcls[id]! & 3, cls) | (bcls[id]! & 4) | (whole ? 4 : 0);
        if (last && masked.length) {
          maskCls = maskedClass(id);
          if (!maskCls) return;
          b = Math.max(b & 3, maskCls & 3) | (b & 4) | (maskCls & 4);
        }
        const changed = b !== bcls[id];
        bcls[id] = b;
        if (!last) return;
        // most entries can't make the list: one multiplication against the worst kept score says so
        if (top.length === limit && stamp[id] !== done && key[id]! * CLASS_WEIGHT[b & 3]! * (b & 4 ? WHOLE_TOKEN : 1) * boost < topScore[limit - 1]!) return;
        if (changed || stamp[id] !== done) consider(id, b);
      };
      const m = this.main;
      const mIds = m.ids;
      const mCls = m.cls;
      const mLen = m.len;
      for (let i = r.m[0]; i < r.m[1]; i++) visit(mIds[i]!, mCls[i]!, mLen[i] === blen);
      const g = this.merging;
      if (g) for (let i = r.g[0]; i < r.g[1]; i++) visit(g.id[i]!, g.cls[i]!, g.tok[i]!.length === tlen);
      const d = this.delta;
      for (let i = r.d[0]; i < r.d[1]; i++) visit(d.id[i]!, d.cls[i]!, d.tok[i]!.length === tlen);
    }
    void matched;
    return top;
  }

  /** Every live contact tokenized now and tested: the slow, obviously right answer (oracle and injected twin). */
  private scan(terms: string[], emailPrefix: string | null, exclude: Set<string>, bit: number, limit: number, typed: string, keep: ((id: number) => boolean) | null = null): ContactHit[] {
    const scored: { id: number; s: number }[] = [];
    for (let id = 0; id < this.n; id++) {
      const f = this.flags[id]!;
      if (f & DEAD) continue;
      const email = this.emails[id]!;
      if ((f & OWN && email !== typed) || exclude.has(email) || (f & SPAM && !(this.sent[id]! > 0))) continue;
      if (emailPrefix !== null && !email.startsWith(emailPrefix)) continue;
      if (keep && !keep(id)) continue;
      const tokens = [...contactTokens(email, [this.names[id]!, ...(this.alts.get(id) ?? []).map((a) => a.name)].filter(Boolean))];
      if (!terms.every((t) => tokens.some(([tok]) => tok.startsWith(t)))) continue;
      // the best class among tokens any term matched, and the bonus when a term is a whole token
      let cls = 0;
      let whole = false;
      for (const [tok, c] of tokens) {
        if (!terms.some((t) => tok.startsWith(t))) continue;
        cls = Math.max(cls, c);
        whole ||= terms.includes(tok);
      }
      scored.push({ id, s: this.score(id, cls, whole, bit) });
    }
    scored.sort((a, b) => (this.before(a.id, a.s, b.id, b.s) ? -1 : 1));
    return scored.slice(0, limit).map((x) => this.hit(x.id));
  }

  /** Test oracle: the brute-force answer. */
  suggestByScan(query: string, o: SuggestOptions = {}): ContactHit[] {
    scanForTests = true;
    try {
      return this.suggest(query, o);
    } finally {
      scanForTests = false;
    }
  }

  /** Bytes held: typed arrays at capacity, strings as V8 stores them, map entries. O(1). */
  allocatedBytes(): number {
    let bytes = this.sent.length * PER_CONTACT;
    const m = this.main;
    bytes += m.chars.byteLength + m.start.byteLength + m.len.byteLength + m.ids.byteLength + m.cls.byteLength;
    bytes += this.deltaChars + this.bulkChars + (this.delta.tok.length + (this.bulk?.tok.length ?? 0)) * (STRING_OVERHEAD + 16);
    if (this.merging) bytes += this.merging.tok.length * (STRING_OVERHEAD + 24);
    bytes += this.stringsHeld + (this.emails.length + this.names.length) * 8;
    bytes += this.byEmail.size * MAP_ENTRY + this.seen.byteLength;
    bytes += this.pool.byteLength;
    return bytes;
  }

  overCaps(): boolean {
    return this.live > this.caps.maxContacts || this.allocatedBytes() > this.caps.maxBytes;
  }

  /** Over a cap: the lowest-ranked tenth (people who only wrote to you first) goes. Returns how many went. */
  async enforceCaps(clock: SliceClock): Promise<number> {
    if (!this.overCaps()) return 0;
    const ids: number[] = [];
    for (let id = 0; id < this.n; id++) if (!(this.flags[id]! & (DEAD | OWN))) ids.push(id);
    // lowest first
    const order = await sortSliced(Int32Array.from(ids), (a, b) => this.before(b, this.key[b]!, a, this.key[a]!), clock);
    const target = Math.max(Math.ceil(this.live * 0.1), this.live - this.caps.maxContacts);
    let evicted = 0;
    for (let k = 0; k < order.length && evicted < target; k++) {
      const id = order[k]!;
      this.flags[id]! |= DEAD;
      this.byEmail.delete(this.emails[id]!);
      this.stringsHeld -= stringBytes(this.emails[id]!) + stringBytes(this.names[id]!);
      this.emails[id] = "";
      this.names[id] = "";
      this.stringsHeld += 2 * stringBytes("");
      for (const a of this.alts.get(id) ?? []) this.stringsHeld -= stringBytes(a.name) + MAP_ENTRY / 2;
      this.alts.delete(id);
      this.forgetLastBy(id);
      this.live--;
      evicted++;
    }
    this.version++;
    return evicted;
  }

  /**
   * Gives evicted contacts' memory back: live contacts get dense ids and every
   * per-contact array and the token segment are rebuilt at their live size.
   * Built in slices beside the current arrays (queries keep answering from
   * them) and swapped in at once. The caller must not add() meanwhile.
   */
  async compact(clock: SliceClock): Promise<void> {
    if (this.live === this.n) return;
    await this.merge(clock);
    const n = this.n;
    const remap = new Int32Array(n).fill(-1);
    let live = 0;
    for (let id = 0; id < n; id++) if (!(this.flags[id]! & DEAD)) remap[id] = live++;
    const capacity = Math.max(live, 16);
    const self = this as unknown as Record<string, Float64Array | Float32Array | Uint32Array | Uint8Array>;
    const arrays: Record<string, Float64Array | Float32Array | Uint32Array | Uint8Array> = {};
    for (const names of [F64, F32, U32, U8]) {
      for (const name of names) {
        const src = self[name]!;
        const out = new (src.constructor as new (n: number) => typeof src)(capacity);
        for (let id = 0; id < n; id++) if (remap[id]! >= 0) out[remap[id]!] = src[id]!;
        arrays[name] = out;
      }
      await clock.tick();
    }
    // plan 287: the live contacts' per-account dates, packed one after another at their new ids, before the swap
    const outAt = arrays.lastAt as Uint32Array;
    const pool = new Float64Array(Math.max(POOL_START, this.poolLive));
    let pooled = 0;
    for (let id = 0; id < n; id++) {
      const to = remap[id]!;
      const k = this.lastN[id]!;
      if (to >= 0 && k) {
        const at = this.lastAt[id]! - 1;
        for (let j = 0; j < 2 * k; j++) pool[pooled + j] = this.pool[at + j]!;
        outAt[to] = pooled + 1;
        pooled += 2 * k;
      }
      if ((id & 16383) === 0) await clock.tick();
    }
    const emails: string[] = Array.from({ length: live }, () => "");
    const names: string[] = Array.from({ length: live }, () => "");
    const alts = new Map<number, AltName[]>();
    const byEmail = new Map<string, number>();
    for (let id = 0; id < n; id++) {
      const to = remap[id]!;
      if (to < 0) continue;
      emails[to] = this.emails[id]!;
      names[to] = this.names[id]!;
      const a = this.alts.get(id);
      if (a) alts.set(to, a);
      byEmail.set(this.emails[id]!, to);
      if ((id & 8191) === 0) await clock.tick();
    }
    const m = this.main;
    const ids = new Int32Array(m.count);
    for (let i = 0; i < m.count; i++) {
      ids[i] = remap[m.ids[i]!]!;
      if ((i & 65535) === 0) await clock.tick();
    }
    // the swap: nothing below yields
    this.main = { ...m, ids };
    this.delta = { tok: this.delta.tok, id: this.delta.id.map((id) => remap[id]!), cls: this.delta.cls };
    for (const [name, a] of Object.entries(arrays)) self[name] = a;
    this.stamp.fill(0);
    this.gen = 0;
    this.emails = emails;
    this.names = names;
    this.alts.clear();
    for (const [k, v] of alts) this.alts.set(k, v);
    this.byEmail = byEmail;
    this.n = live;
    this.live = live;
    // (lastAt and lastN moved with their contacts, the pool packed above)
    this.pool = pool;
    this.poolUsed = this.poolLive = pooled;
    this.stringsHeld = 0;
    for (let id = 0; id < live; id++) this.stringsHeld += stringBytes(emails[id]!) + stringBytes(names[id]!);
    for (const a of alts.values()) for (const x of a) this.stringsHeld += stringBytes(x.name) + MAP_ENTRY / 2;
    this.shortCache.clear();
    this.version++;
  }

  /** The live contacts (ids compacted), their tokens and the applied messages, for the next start. */
  async snapshot(identity: string, clock: SliceClock): Promise<Uint8Array> {
    if (!this.revision) throw new Error("the contact index has no revision");
    const revision = this.revision;
    await this.merge(clock);
    // the service never adds while this runs (one loop does both); lookups may, and only read
    const remap = new Int32Array(this.n).fill(-1);
    let live = 0;
    for (let id = 0; id < this.n; id++) if (!(this.flags[id]! & DEAD)) remap[id] = live++;
    const pick = <T extends Float64Array | Float32Array | Uint32Array | Uint8Array>(src: T): T => {
      const out = new (src.constructor as new (n: number) => T)(live);
      for (let id = 0; id < this.n; id++) if (remap[id]! >= 0) out[remap[id]!] = src[id]!;
      return out;
    };
    const emails: string[] = [];
    const names: string[] = [];
    const altOwner: number[] = [];
    const altNames: string[] = [];
    const altW: number[] = [];
    const altSelf: number[] = [];
    const altIn: number[] = [];
    const altLive: number[] = [];
    const lastById: number[] = [];
    const lastByLen: number[] = [];
    const lastByPairs: Float64Array[] = [];
    for (let id = 0; id < this.n; id++) {
      if (remap[id]! < 0) continue;
      emails.push(this.emails[id]!);
      names.push(this.names[id]!);
      const k = this.lastN[id]!;
      if (k) {
        lastById.push(remap[id]!);
        lastByLen.push(k);
        lastByPairs.push(this.pool.subarray(this.lastAt[id]! - 1, this.lastAt[id]! - 1 + 2 * k));
      }
      for (const a of this.alts.get(id) ?? []) {
        altOwner.push(remap[id]!);
        altNames.push(a.name);
        altW.push(a.w);
        altSelf.push(a.self ? 1 : 0);
        altIn.push(a.in);
        altLive.push(a.live ? 1 : 0);
      }
      if ((id & 16383) === 0) await clock.tick();
    }
    // the main segment without dead contacts' entries, ids remapped; starts are implied by the lengths
    const m = this.main;
    let keep = 0;
    let total = 0;
    for (let i = 0; i < m.count; i++) {
      if (remap[m.ids[i]!]! < 0) continue;
      keep++;
      total += m.len[i]!;
    }
    const chars = new Uint8Array(total);
    const len = new Uint8Array(keep);
    const ids = new Int32Array(keep);
    const cls = new Uint8Array(keep);
    for (let i = 0, k = 0, at = 0; i < m.count; i++) {
      const to = remap[m.ids[i]!]!;
      if (to < 0) continue;
      chars.set(m.chars.subarray(m.start[i]!, m.start[i]! + m.len[i]!), at);
      len[k] = m.len[i]!;
      ids[k] = to;
      cls[k] = m.cls[i]!;
      at += m.len[i]!;
      k++;
      if ((i & 16383) === 0) await clock.tick();
    }
    // tokens that arrived during the merge: a small sorted list of their own
    const d = this.delta;
    const dKeep: number[] = [];
    for (let x = 0; x < d.tok.length; x++) if (remap[d.id[x]!]! >= 0) dKeep.push(x);
    const str = async (name: string, list: string[]) => {
      const p = await packStrings(list, clock);
      return { [`${name}.lens`]: p.lens, [`${name}.bytes`]: p.bytes };
    };
    const sections = {
      ...(await str("emails", emails)),
      ...(await str("names", names)),
      ...(await str("altNames", altNames)),
      ...(await str("dTok", dKeep.map((x) => d.tok[x]!))),
      nameW: pick(this.nameW),
      sent: pick(this.sent),
      recv: pick(this.recv),
      last: pick(this.last),
      accounts: pick(this.accounts),
      flags: pick(this.flags),
      altOwner: Uint32Array.from(altOwner),
      altW: Float64Array.from(altW),
      altSelf: Uint8Array.from(altSelf),
      chars,
      len,
      ids,
      cls,
      dId: Int32Array.from(dKeep.map((x) => remap[d.id[x]!]!)),
      dCls: Uint8Array.from(dKeep.map((x) => d.cls[x]!)),
      seen: this.seen.words(),
      accountIds: Uint32Array.from(this.accountBits.keys()),
      accountBits: Uint32Array.from(this.accountBits.values()),
      lastById: Uint32Array.from(lastById),
      lastByLen: Uint8Array.from(lastByLen),
      lastBy: flat(lastByPairs),
      sentIn: pick(this.sentIn),
      liveIn: pick(this.liveIn),
      nameIn: pick(this.nameIn),
      altIn: Uint32Array.from(altIn),
      altLive: Uint8Array.from(altLive),
    };
    const changes = this.changes;
    const packed = await packSnapshot({ ...CONTACTS_SNAPSHOT, identity }, revision, { contacts: live, entries: keep, bytes: total }, sections, clock);
    this.changes = Math.max(0, this.changes - changes);
    return sealSnapshot(packed, clock);
  }

  /** Replaces this index with a snapshot's; false if it is damaged or of another kind. */
  async restore(bytes: Uint8Array, identity: string, clock: SliceClock): Promise<boolean> {
    const r = await readSnapshot(bytes, { ...CONTACTS_SNAPSHOT, identity }, clock);
    if (!r) return false;
    try {
      const s = r.sections;
      const emails = await unpackStrings(s, "emails", clock);
      const names = await unpackStrings(s, "names", clock);
      const n = emails.length;
      const sent = Float64Array.from(s.f64("sent"));
      const recv = Float64Array.from(s.f64("recv"));
      const last = Float64Array.from(s.f64("last"));
      const nameW = Float32Array.from(s.f32("nameW"));
      const accounts = Uint32Array.from(s.u32("accounts"));
      const sentIn = Uint32Array.from(s.u32("sentIn"));
      const liveIn = Uint32Array.from(s.u32("liveIn"));
      const nameIn = Uint32Array.from(s.u32("nameIn"));
      const flags = Uint8Array.from(s.u8("flags"));
      if (names.length !== n || [sent, recv, last, nameW, accounts, sentIn, liveIn, nameIn, flags].some((a) => a.length !== n)) return false;
      // plan 446: live evidence is of mail the contact was seen in, and a name's of mail its address was live in
      for (let id = 0; id < n; id++) if (liveIn[id]! & ~accounts[id]! || nameIn[id]! & ~liveIn[id]!) return false;
      const len = Uint8Array.from(s.u8("len"));
      const ids = Int32Array.from(s.i32("ids"));
      const cls = Uint8Array.from(s.u8("cls"));
      const entries = ids.length;
      if (len.length !== entries || cls.length !== entries) return false;
      let total = 0;
      for (let i = 0; i < entries; i++) {
        if (ids[i]! < 0 || ids[i]! >= n || cls[i]! < 1 || cls[i]! > 3 || len[i]! < 1 || len[i]! > MAX_TOKEN * 3) return false;
        total += len[i]!;
        if ((i & 65535) === 0) await clock.tick();
      }
      const chars = Uint8Array.from(s.u8("chars"));
      if (chars.length !== total) return false;
      const start = new Uint32Array(entries);
      for (let i = 0, at = 0; i < entries; i++) {
        start[i] = at;
        at += len[i]!;
        if ((i & 262143) === 0) await clock.tick();
      }
      const altOwner = s.u32("altOwner");
      const altNames = await unpackStrings(s, "altNames", clock);
      const altW = s.f64("altW");
      const altSelf = s.u8("altSelf");
      const altIn = s.u32("altIn");
      const altLive = s.u8("altLive");
      if ([altNames, altW, altSelf, altIn, altLive].some((a) => a.length !== altOwner.length)) return false;
      for (let i = 0; i < altOwner.length; i++) if (altOwner[i]! >= n || altIn[i]! & ~liveIn[altOwner[i]!]!) return false;
      const dTok = await unpackStrings(s, "dTok", clock);
      const dId = Array.from(s.i32("dId"));
      const dCls = Array.from(s.u8("dCls"));
      if (dTok.length !== dId.length || dCls.length !== dId.length || dId.some((id) => id < 0 || id >= n)) return false;
      const seen = s.u32("seen");
      const accountIds = s.u32("accountIds");
      const accountBits = s.u32("accountBits");
      if (accountIds.length !== accountBits.length || accountIds.length > 32) return false;
      const lastById = s.u32("lastById");
      const lastByLen = s.u8("lastByLen");
      const lastByPairs = s.f64("lastBy");
      if (lastByLen.length !== lastById.length || lastByLen.reduce((a, k) => a + k * 2, 0) !== lastByPairs.length) return false;
      // each contact once, its pairs exactly its accounts' bits (two or more), each once, with a real date; whom you wrote
      // to from an account is someone seen in it
      const owners = new Set<number>();
      for (let i = 0, at = 0; i < lastById.length; i++) {
        const id = lastById[i]!;
        const k = lastByLen[i]!;
        if (id >= n || owners.has(id) || k < 2) return false;
        owners.add(id);
        let bits = 0;
        for (let j = 0; j < k; j++, at += 2) {
          const b = lastByPairs[at]!;
          const bit = (1 << b) >>> 0;
          if (!Number.isInteger(b) || b < 0 || b > 31 || bits & bit || !Number.isFinite(lastByPairs[at + 1]!)) return false;
          bits = (bits | bit) >>> 0;
        }
        if (bits !== accounts[id]) return false;
      }
      // and every contact in two accounts or more has its dates (else its accounts would read its overall last date)
      for (let id = 0; id < n; id++) if (sentIn[id]! & ~accounts[id]! || (accounts[id]! & (accounts[id]! - 1) && !owners.has(id))) return false;
      // valid: replace everything
      this.n = n;
      this.live = n;
      this.emails = emails;
      this.names = names;
      this.sent = sent;
      this.recv = recv;
      this.last = last;
      this.nameW = nameW;
      this.accounts = accounts;
      this.sentIn = sentIn;
      this.liveIn = liveIn;
      this.nameIn = nameIn;
      this.flags = flags;
      const capacity = Math.max(n, 16);
      this.key = new Float64Array(capacity);
      this.best = new Float64Array(capacity);
      this.m3 = new Uint32Array(capacity);
      this.m2 = new Uint32Array(capacity);
      this.m1 = new Uint32Array(capacity);
      this.mw = new Uint32Array(capacity);
      this.stamp = new Uint32Array(capacity);
      this.bcls = new Uint8Array(capacity);
      this.lastAt = new Uint32Array(capacity);
      this.lastN = new Uint8Array(capacity);
      this.resize(capacity);
      this.gen = 0;
      for (let id = 0; id < n; id++) {
        this.rekey(id);
        if ((id & 65535) === 0) await clock.tick();
      }
      this.main = { chars, start, len, ids, cls, count: entries };
      for (let i = 0; i < entries; i++) {
        const id = ids[i]!;
        const bit = initialBit(chars[start[i]!]!);
        const c = cls[i]!;
        if (c === 3) this.m3[id]! |= bit;
        else if (c === 2) this.m2[id]! |= bit;
        else this.m1[id]! |= bit;
        if (len[i] === 1) this.mw[id]! |= bit;
        if ((i & 65535) === 0) await clock.tick();
      }
      this.alts.clear();
      for (let i = 0; i < altOwner.length; i++) {
        let list = this.alts.get(altOwner[i]!);
        if (!list) this.alts.set(altOwner[i]!, (list = []));
        list.push({ name: altNames[i]!, w: altW[i]!, self: altSelf[i] === 1, in: altIn[i]!, live: altLive[i] === 1 });
      }
      this.byEmail = new Map();
      for (let id = 0; id < n; id++) {
        this.byEmail.set(emails[id]!, id);
        if ((id & 16383) === 0) await clock.tick();
      }
      this.stringsHeld = 0;
      for (let id = 0; id < n; id++) this.stringsHeld += stringBytes(emails[id]!) + stringBytes(names[id]!);
      for (const a of altNames) this.stringsHeld += stringBytes(a) + MAP_ENTRY / 2;
      this.merging = null;
      this.delta = { tok: dTok, id: dId, cls: dCls };
      this.deltaChars = dTok.reduce((a, t) => a + t.length, 0);
      for (let x = 0; x < dTok.length; x++) this.mask(dId[x]!, dTok[x]!, dCls[x]!);
      this.bulk = null;
      this.seen.load(seen);
      this.accountBits.clear();
      for (let i = 0; i < accountIds.length; i++) this.accountBits.set(accountIds[i]!, accountBits[i]!);
      this.pool = new Float64Array(Math.max(POOL_START, lastByPairs.length));
      this.pool.set(lastByPairs);
      this.poolUsed = this.poolLive = lastByPairs.length;
      for (let i = 0, at = 0; i < lastById.length; i++) {
        this.lastAt[lastById[i]!] = at + 1;
        this.lastN[lastById[i]!] = lastByLen[i]!;
        at += lastByLen[i]! * 2;
      }
      this.writtenCache.clear();
      this.revision = r.revision;
      this.changes = 0;
      this.version++;
      this.shortCache.clear();
      return true;
    } catch {
      return false;
    }
  }
}

/** Plan 287: the per-account last dates, each contact's pairs end to end (a snapshot's section). */
function flat(rows: readonly Float64Array[]): Float64Array {
  const out = new Float64Array(rows.reduce((a, r) => a + r.length, 0));
  let at = 0;
  for (const r of rows) {
    out.set(r, at);
    at += r.length;
  }
  return out;
}

/** Plan 287: Everyone's lists kept at once, one per filter (the last few asked). */
const WRITTEN_CACHED = 4;

/**
 * A message's preview in the list (and a notification's): its unquoted lines, run together with their whitespace
 * collapsed, cut at 200 characters with "…". Plan 394: one function for both stores and a captured body, and clean of
 * what a plain part carries as markup (a newsletter's Markdown links, bare and bracketed URLs, stray tags and entities,
 * heading marks), so a row says words. Reads no further than the preview needs.
 */

import { BODY_PART_UNITS } from "./body-parts";

const SNIPPET_MAX = 200;
/** How much of one line is read: a 200-character preview never needs a whole minified or encoded line. */
const LINE_READ = 8192;

const ANGLE_URL = /<\s*(?:https?:\/\/|www\.|mailto:)[^<>\s]*\s*>/gi;
/**
 * `[text](target "title")` and `![alt](target)`: the words stay. The target one balanced pair deep ("a_(b)"), no spaces
 * but before its title: each part starts on a character the one before can't take, so a broken one fails at once.
 */
const MD_LINK = /!?\[([^[\]]*)\]\( ?<?(?:[^()\s<>]|\([^()\s]*\))*>?(?: (?:"[^"]*"|'[^']*'))? ?\)/g;
/** (to a bracket: "(https://…)" leaves "()", which goes) */
const BARE_URL = /(?<![\p{L}\p{N}@.\-/])(?:https?:\/\/|www\.|mailto:)[^\s<>"()[\]]*/giu;
/** What removing a link's target leaves: "()", "[]", "<>". */
const EMPTY_PAIR = /\(\s*\)|\[\s*\]|<\s*>/g;
const COMMENT = /<!--[^]*?(?:-->|$)/g;
/** A tag: "<" and a tag's name, never "<ana@x.com>" or "a < b". */
const TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/gi;
const ENTITY = /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z][a-z0-9]{1,31}));/gi;
const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", bull: "•", middot: "·",
  copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", yen: "¥", cent: "¢", deg: "°",
  zwnj: "", zwj: "", shy: "", lrm: "", rlm: "",
};
/** A heading's marks ("## News"), or a line that is only a rule or heading marks ("###", "---", "==="). */
const HEADING = /^#{1,6}(?=\s|$)/;
const RULE_ONLY = /^(?:#+|[-=*_]{3,})$/;

function entity(all: string, dec: string | undefined, hex: string | undefined, name: string | undefined): string {
  if (name) return NAMED[name.toLowerCase()] ?? "";
  const code = dec ? Number(dec) : Number.parseInt(hex!, 16);
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
}

/** One unquoted line as its preview reads it: markup out, whitespace collapsed, trimmed ("" for nothing left). */
export function cleanSnippetLine(line: string): string {
  let s = line.trimStart().slice(0, LINE_READ);
  // most lines carry no markup at all: nothing to do but collapse
  if (/[<[\]&#:*=_-]|www\./i.test(s)) {
    // (a Markdown link first: its target may be bracketed)
    s = s.replace(MD_LINK, "$1").replace(ANGLE_URL, " ").replace(BARE_URL, " ").replace(EMPTY_PAIR, " ").replace(COMMENT, " ").replace(TAG, " ").replace(ENTITY, entity);
    s = s.trim();
    if (RULE_ONLY.test(s)) return "";
    s = s.replace(HEADING, "");
  }
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Lines fed in chunks (a body's parts, or the whole text at once), each read as the preview needs it: a quoted one (">"
 * first) skipped, an unquoted one's first LINE_READ characters kept from its first non-space. Linear however the text runs.
 */
class SnippetLines {
  private text = "";
  /** "rest": a line read as far as LINE_READ, the rest of it skipped */
  private state: "leading" | "quoted" | "text" | "rest" = "leading";
  private line = "";
  private full = false;

  /** True once the preview is full: nothing more needs reading. */
  push(chunk: string): boolean {
    let at = 0;
    while (at < chunk.length && !this.full) {
      let end = chunk.indexOf("\n", at);
      const ends = end >= 0;
      if (!ends) end = chunk.length;
      if (this.state === "leading") {
        // the first non-space of the line, or its end (never searched past it: a long run of blank lines stays linear)
        LEAD.lastIndex = at;
        const m = LEAD.exec(chunk);
        const first = m && m.index < end ? m.index : end;
        if (first < end) {
          if (chunk[first] === ">") this.state = "quoted";
          else { this.state = "text"; at = first; }
        }
      }
      if (this.state === "text") {
        this.line += chunk.slice(at, Math.min(end, at + LINE_READ - this.line.length));
        // as much of the line as is read: it counts now, so a preview it fills doesn't wait for the line's end (Codex review)
        if (this.line.length >= LINE_READ) {
          this.endLine();
          if (!ends) this.state = "rest";
        }
      }
      if (ends) this.endLine();
      at = end + 1;
    }
    return this.full;
  }

  private endLine(): void {
    if (this.state === "text" && this.line) {
      const clean = cleanSnippetLine(this.line);
      if (clean) this.text += this.text ? ` ${clean}` : clean;
      if (this.text.length > SNIPPET_MAX) this.full = true;
    }
    this.state = "leading";
    this.line = "";
  }

  result(): string {
    if (!this.full) this.endLine();
    return this.text.length > SNIPPET_MAX ? `${this.text.slice(0, SNIPPET_MAX - 1)}…` : this.text;
  }
}
const LEAD = /\S|\n/g;

/** A message's preview from its text (see above). */
export function makeSnippet(text: string | null | undefined): string {
  if (!text) return "";
  const lines = new SnippetLines();
  lines.push(text);
  return lines.result();
}

/**
 * The same preview from a body held in parts (a captured large one), or a long text read a storage unit at a time,
 * yielding between them (a body of quoted lines is read to its end); equal to `makeSnippet`.
 */
export async function prepareBodySnippet(text: string | null | undefined, yieldTo: () => Promise<void>, parts?: readonly string[]): Promise<string> {
  if (!text && !parts?.length) return "";
  const lines = new SnippetLines();
  const chunks = parts ?? (function* () { for (let start = 0; start < text!.length; start += BODY_PART_UNITS) yield text!.slice(start, start + BODY_PART_UNITS); })();
  for (const chunk of chunks) {
    if (lines.push(chunk)) break;
    await yieldTo();
  }
  return lines.result();
}

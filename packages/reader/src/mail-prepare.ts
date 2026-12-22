import { DESIGN_HINT, hasRemoteContentDom, mailDesignDom, REMOTE_HINT } from "./mail";
import { applyMailStyles, type MailStyles } from "./mail-css";
import { mayHaveQuote, stripTrailingQuote } from "./quote-html";
import { linkifyHtml } from "./linkify-html";

export interface PreparedMail {
  styles: MailStyles;
  designed: boolean;
  /**
   * Whether the folded main HTML alone has a design (equals designed when main is null): a plain reply over a designed
   * mail's history reads as the plain mail it shows, so it never sits on a paper the dark converter has nothing to turn.
   */
  designedMain: boolean;
  /** Sanitized, styled, quiet-marked full HTML. */
  clean: string;
  /** Folded main HTML when a trailing quote was stripped; null otherwise. */
  main: string | null;
  /** Whether the full HTML contains remote image/CSS URLs. */
  remoteFull: boolean;
  /** Whether the folded main HTML contains remote image/CSS URLs (equals remoteFull when main is null). */
  remoteMain: boolean;
  /** Whether the sanitized DOM contains any `<img src="cid:...">` (gates `resolveCidHtml`). */
  hasCidInClean: boolean;
  /**
   * Plan 394: the folded history's lines when it starts at a mail program's header (where answers may be written inside
   * it), for the reader to compare with the mail it quotes; null otherwise.
   */
  history: string[] | null;
}

const MAX_ENTRIES = 64;
const MAX_CHARS = 8_000_000;

interface CacheItem {
  value: PreparedMail;
  chars: number;
}

/**
 * Bounded LRU of prepared reader HTML (plan 360).
 * Accounts for raw key + clean + folded main + css + watched strings (Codex critique #7).
 */
export class MailPrepareCache {
  private readonly entries = new Map<string, CacheItem>();
  private totalChars = 0;

  constructor(
    private readonly maxEntries = MAX_ENTRIES,
    private readonly maxChars = MAX_CHARS,
  ) {}

  get(key: string): PreparedMail | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.value;
  }

  set(key: string, value: PreparedMail): void {
    const chars = key.length + value.clean.length + (value.main?.length ?? 0) + value.styles.css.length + value.styles.watched.length + (value.history?.reduce((n, l) => n + l.length + 1, 0) ?? 0);
    if (chars > this.maxChars) return;
    const prev = this.entries.get(key);
    if (prev) {
      this.totalChars -= prev.chars;
      this.entries.delete(key);
    }
    this.entries.set(key, { value, chars });
    this.totalChars += chars;
    for (const [oldest, item] of this.entries) {
      if (this.entries.size <= this.maxEntries && this.totalChars <= this.maxChars) break;
      if (oldest === key) continue;
      this.totalChars -= item.chars;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  get bytesApprox(): number {
    return this.totalChars;
  }

  clear(): void {
    this.entries.clear();
    this.totalChars = 0;
  }
}

const sharedCache = new MailPrepareCache();

/**
 * Single-pass HTML mail preparation (plan 360):
 * Runs sanitize → applyMailStyles → mailDesignDom → hasRemoteContentDom → stripTrailingQuote
 * on ONE parsed DOM instead of 4 separate DOMParser passes, while preserving fast regex skips
 * for unstyled/URL-free mail (Codex critique #6) and bounded LRU caching across re-opens.
 */
export function prepareMailHtml(
  html: string,
  sanitize: (raw: string) => HTMLElement,
  options: { section: boolean; protocolRelative: boolean; cache?: MailPrepareCache | null },
): PreparedMail {
  const cache = options.section ? null : (options.cache === undefined ? sharedCache : options.cache);
  if (cache) {
    const key = `${options.protocolRelative ? "1" : "0"}\0${html}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const built = buildPrepared(html, sanitize, false, options.protocolRelative);
    cache.set(key, built);
    return built;
  }
  return buildPrepared(html, sanitize, options.section, options.protocolRelative);
}

function buildPrepared(
  html: string,
  sanitize: (raw: string) => HTMLElement,
  section: boolean,
  protocolRelative: boolean,
): PreparedMail {
  const body = sanitize(html);
  // plan 394: a URL or an address written as text links, as in plain-text mail
  linkifyHtml(body);
  const { css, watched, painted } = applyMailStyles(body);
  // Skip DOM walk on plain, uncolored mail (Codex critique #6); still run if a style attribute holds entities like `c&#111;lor:` (Codex code review #3)
  const mayHaveEncodedStyle = /\bstyle\s*=\s*[^>]*(?:&#|&[a-z]+;)/i.test(html);
  const designed = painted || DESIGN_HINT.test(html) || mayHaveEncodedStyle ? mailDesignDom(body).designed : false;
  const clean = body.innerHTML;
  const remoteFull = REMOTE_HINT.test(clean) ? hasRemoteContentDom(body, protocolRelative) : false;
  let hasCidInClean = false;
  if (/cid:/i.test(clean)) {
    const imgs = body.getElementsByTagName("img");
    for (let i = 0; i < imgs.length; i++) {
      if (/^cid:/i.test(imgs[i]!.getAttribute("src") ?? "")) {
        hasCidInClean = true;
        break;
      }
    }
  }
  let main: string | null = null;
  let remoteMain = remoteFull;
  let designedMain = designed;
  let history: string[] | null = null;
  // (folded here whatever its history holds: the reader decides with the mail it quotes, which the cache doesn't key on)
  if (!section && mayHaveQuote(clean) && stripTrailingQuote(body, (lines) => ((history = [...lines]), false))) {
    // (a plain part of a designed mail gets the quiet marks the whole one didn't)
    if (designed) designedMain = mailDesignDom(body).designed;
    main = body.innerHTML;
    remoteMain = remoteFull && REMOTE_HINT.test(main) ? hasRemoteContentDom(body, protocolRelative) : false;
  }
  return { styles: { css, watched }, designed, designedMain, clean, main, remoteFull, remoteMain, hasCidInClean, history };
}

/** Tests only: clear the shared prepared-HTML cache. */
export function clearMailPrepareCacheForTests(): void {
  sharedCache.clear();
}

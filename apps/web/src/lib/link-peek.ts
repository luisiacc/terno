/**
 * Plan 395: where a link in a mail really goes, said quietly while it's hovered or focused (a line at the reader's foot,
 * `components/link-peek.tsx`) and as the link's own description for a screen reader. Only what a click does: a page
 * (http, https) or an address to write to (`menu-link.ts`, plan 284's reading of the raw `href`); anything else a click
 * ignores, so nothing is said.
 */
import { t } from "@terno/i18n";
import { menuLink, type MenuLink } from "@terno/reader/menu-link";

export interface LinkDestination {
  /** "http://" for a page that isn't encrypted; none for https and addresses */
  scheme: string | null;
  /** the parsed host (a user part never counts; a non-ASCII name in its ASCII form; a port that isn't the default), or the addresses */
  host: string;
  /** the path, query and fragment; empty for a site's root and for addresses */
  rest: string;
  /** the site the link's words name, when they name another one than it goes to */
  not: string | null;
}

/**
 * The words start like an address (bare words such as `file.pdf` would read as one): the site they name, with a caption
 * after it or not ("www.bank.test — sign in").
 */
function namedSite(words: string): string | null {
  // (prose punctuation after it isn't part of it: "www.bank.test, our help site", Codex code review round 2)
  const w = /^\s*((?:https?:\/\/|www\.)\S+)/i.exec(words)?.[1]?.replace(/[.,;:!?)\]]+$/, "");
  if (!w) return null;
  try {
    return new URL(/^www\./i.test(w) ? `http://${w}` : w).hostname || null;
  } catch {
    return null;
  }
}

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");
/** One site: the same host, or one under the other (`bank.test`, `secure.bank.test`); never a look-alike suffix. */
export function sameSite(a: string, b: string): boolean {
  const x = bare(a), y = bare(b);
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

/** Where a link the menu reads goes, and whether its words claim another site. */
export function describeLink(link: MenuLink | null, words: string): LinkDestination | null {
  if (!link) return null;
  if (link.kind === "mail") return { scheme: null, host: link.to, rest: "", not: null };
  let url: URL;
  try {
    url = new URL(link.href);
  } catch {
    return null;
  }
  if (!url.hostname) return null;
  const rest = `${url.pathname === "/" ? "" : url.pathname}${url.search}${url.hash}`;
  const named = namedSite(words);
  return { scheme: url.protocol === "http:" ? "http://" : null, host: url.host, rest, not: named && !sameSite(named, url.hostname) ? named : null };
}

/**
 * What a click on a link element opens, as `mail-body.tsx`'s click reads it: the address resolved (a `//host/path` link
 * takes the page's scheme), nothing for an empty or in-page one (it would resolve to the app's own address).
 */
function clickedLink(a: Element): MenuLink | null {
  const raw = a.getAttribute("href")?.trim();
  if (!raw || raw.startsWith("#")) return null;
  const resolved = (a as Partial<HTMLAnchorElement>).href;
  return menuLink(typeof resolved === "string" && resolved ? resolved : raw);
}

/** A link element in a mail: where it goes, its words its text. */
export function destinationOf(a: Element): LinkDestination | null {
  return describeLink(clickedLink(a), a.textContent ?? "");
}

/**
 * What a screen reader hears after the link's name: where it goes (a page's site, an address to write to), unless the
 * name already says it; on a mismatch, always. None for what a click ignores.
 */
export function spokenDestination(a: Element): string | null {
  const link = clickedLink(a);
  const name = a.getAttribute("aria-label")?.trim() || a.textContent || "";
  const d = describeLink(link, name);
  if (!d) return null;
  const says = (what: string) => name.toLowerCase().includes(what.toLowerCase());
  if (link?.kind === "mail") return says(d.host) ? null : t("reader.link.writesTo", { address: d.host });
  const host = d.host.replace(/^www\./i, "");
  if (d.not) return t("reader.link.goesToNot", { host, shown: d.not });
  return says(host) ? null : t("reader.link.goesTo", { host });
}

/** Sets (or takes away, even one the mail wrote: it can't describe its own link) every link's description. */
export function describeLinks(root: ParentNode): void {
  for (const a of root.querySelectorAll("a[href]")) describeLinkFor(a);
}

export function describeLinkFor(a: Element): void {
  const spoken = spokenDestination(a);
  if (!spoken) return void a.removeAttribute("aria-description");
  a.setAttribute("aria-description", spoken);
  // (a reference to the mail's own words would be heard instead: Codex code review)
  a.removeAttribute("aria-describedby");
}

/** The line's state: the link the user went to last (by pointer or by Tab) wins; each is tied to the element that set it. */
export interface LinkPeekState {
  /** what the line shows now; null: it's hidden */
  shown: LinkDestination | null;
  /** the last one shown, kept so the line fades out with its words */
  last: LinkDestination | null;
}

export type PeekKind = "hover" | "focus";

export interface LinkPeek {
  get(): LinkPeekState;
  subscribe(listener: () => void): () => void;
  show(kind: PeekKind, source: Element, link: LinkDestination): void;
  /** only if `source` is still the one that set it (a newer link's line stays) */
  hide(kind: PeekKind, source: Element): void;
  /** the pointer moved over the hovered link after a Tab elsewhere: its link is the one said again */
  pointerMoved(): void;
  /** a scroll: the pointer is over something else now; a focused link is still focused */
  hideHover(): void;
  /** a mail's document or a body going: whatever its links set */
  forget(owner: Document | Element): void;
}

/** One per reader view: a hover writes here and only the line re-renders, never the mail. */
export function createLinkPeek(): LinkPeek {
  const entries: Record<PeekKind, { source: Element; link: LinkDestination } | null> = { hover: null, focus: null };
  // Tab to a link with the pointer resting on another: the one Enter opens is said (Codex code review)
  let latest: PeekKind = "hover";
  let state: LinkPeekState = { shown: null, last: null };
  const listeners = new Set<() => void>();
  const publish = () => {
    const shown = (entries[latest] ?? entries[latest === "hover" ? "focus" : "hover"])?.link ?? null;
    if (shown === state.shown) return;
    state = { shown, last: shown ?? state.last };
    for (const l of listeners) l();
  };
  const owns = (owner: Document | Element, source: Element) => ("nodeType" in owner && owner.nodeType === 9 ? source.ownerDocument === owner : owner.contains(source));
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    show(kind, source, link) {
      // (the pointer crossing a link's own children says the same link again)
      if (entries[kind]?.source === source && latest === kind) return;
      entries[kind] = { source, link };
      latest = kind;
      publish();
    },
    hide(kind, source) {
      if (entries[kind]?.source !== source) return;
      entries[kind] = null;
      publish();
    },
    pointerMoved() {
      if (latest === "hover" || !entries.hover) return;
      latest = "hover";
      publish();
    },
    hideHover() {
      if (!entries.hover) return;
      entries.hover = null;
      publish();
    },
    forget(owner) {
      for (const kind of ["hover", "focus"] as const) if (entries[kind] && owns(owner, entries[kind].source)) entries[kind] = null;
      publish();
    },
  };
}

/**
 * Plan 397 §3: what the reader screen and its WebView page (apps/mobile/reader/page.ts) say to each other. The screen
 * hands the page one message's HTML and how to show it (`ReaderConfig`, set before the page's script runs); the page
 * answers with what it found and its height, and hands every tapped link back (`ReaderEvent`). Plain data, both ways.
 */

/** A look's colors (the desktop's mailColors): the page, its ink, quiet ink, links, a search mark, a card, a rule */
export interface MailColors {
  bg: string;
  fg: string;
  quiet: string;
  link: string;
  mark: string;
  card: string;
  border: string;
}

export interface ReaderConfig {
  html: string;
  /** quoted history folded away (plan 318: it starts folded) */
  folded: boolean;
  /** the setting's "HTML mail": the theme's colors where they fit ("auto"), or always on paper */
  appearance: "auto" | "paper";
  /** the phone is dark: a designed mail is converted (plan 295), unless `original` */
  dark: boolean;
  /** "Show original": a designed mail as it was written, on its paper */
  original: boolean;
  colors: { themed: MailColors; paper: MailColors };
  /** the reader's type: CSS `font` */
  font: string;
  /** the page's side margin, as the screen's text: px */
  gutter: number;
  /** the full view: the whole mail, scrolling in its own page, nothing capped or cropped */
  full: boolean;
}

/** what a tapped link is (`@terno/reader/menu-link`'s MenuLink): an address to write to, or a page to open */
export type ReaderLink = { kind: "mail"; to: string; subject: string } | { kind: "web"; href: string };

export type ReaderEvent =
  /** prepared and shown: whether it's designed (its own colors), darkened, has remote pictures held back, a quote folded, and its own pictures' sources (cid:), in order */
  | { kind: "ready"; designed: boolean; darkened: boolean; remote: boolean; quote: boolean; cids: string[] }
  /** its height, and whether some of it can't be seen there (past the cap, or in a box of its own that scrolls) */
  | { kind: "height"; height: number; clipped: boolean }
  | { kind: "link"; link: ReaderLink };

/** The page's functions the screen calls (by injected script) */
export const PAGE_CALLS = {
  /** each of the mail's own pictures, in the order `ready` gave: its data URL, or null to leave it out */
  pictures: "__ternoPictures",
} as const;

/** The global the screen sets the config on before the page's script runs */
export const CONFIG_GLOBAL = "__ternoReader";

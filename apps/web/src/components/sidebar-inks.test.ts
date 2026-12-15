/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Plan 465: what's drawn on the sidebar's ground is drawn in the sidebar's own inks and fills (sidebar-muted, -count,
 * -ring, -destructive-ink, -field, -ghost), never the page's: a palette whose sidebar is another lightness than its page
 * (First Snow's deep green beside white) would lose it. The page's own stay on what sits on its own surface on the sidebar
 * (a card, an input, a popover), each listed below with why.
 */
const ROOT = join(import.meta.dirname, "../../../..");
const FILES = [
  "apps/web/src/components/sidebar.tsx",
  "apps/web/src/components/accounts-heading.tsx",
  "apps/web/src/components/connection-pill.tsx",
  "apps/web/src/components/first-sync-pill.tsx",
  "apps/web/src/components/sign-in-notice.tsx",
  "apps/web/src/components/update-pill.tsx",
  "apps/web/src/components/folder-rows.tsx",
  "apps/web/src/components/space-squares.tsx",
  "apps/web/src/components/accounts-fold-tip.tsx",
  "apps/web/src/components/pro-offer-card.tsx",
  "apps/web/src/components/christmas-offer-card.tsx",
  // Settings' own sidebar
  "apps/web/src/components/settings-dialog.tsx#<nav data-dialog-handle..</nav>",
  // the setup's preview: its sidebar alone (its list and reader are the page's)
  "apps/web/src/components/first-run-preview.tsx#function Sidebar(..function List(",
];
/** a page ink or fill, with any variant prefix (hover:, dark:aria-expanded:, …) */
const PAGE = /(?<![\w-])(?:[\w-]+:)*(?:text-muted-foreground|text-unread-ink|text-destructive-ink|ring-ring|ring-primary|bg-muted|bg-field)(?![\w-])/;
/** lines drawn on their own surface: a card or an input on the sidebar */
const OWN_SURFACE = /(?<![\w-])bg-(?:card|background)(?![\w-])/;
const ALLOWED: readonly { file: string; has: string; why: string }[] = [
  { file: "sidebar.tsx", has: 'flex size-(--icon-nav) items-center justify-center text-muted-foreground">', why: "the compose pill's glyph, on the pill's card" },
  { file: "update-pill.tsx", has: 'text-2xs text-muted-foreground tabular-nums">{meta}', why: "the update popover's details, on the popover" },
  { file: "update-pill.tsx", has: "text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", why: "the popover's notes toggle" },
  { file: "first-run-preview.tsx", has: 'flex size-(--icon-nav) items-center justify-center text-muted-foreground">', why: "the preview's compose pill, on its card" },
];

describe("the sidebar in its own inks (plan 465)", () => {
  it.each(FILES)("%s draws nothing on the sidebar in the page's inks", (entry) => {
    const [file, span] = entry.split("#") as [string, string | undefined];
    const all = readFileSync(join(ROOT, file), "utf8").split("\n").map((text, i) => ({ text, line: i + 1 }));
    // a span "from..to": the lines from the one with `from` up to the one with `to`
    const [from, to] = span?.split("..") ?? [];
    const start = from ? all.findIndex((l) => l.text.includes(from)) : 0;
    const end = to ? all.findIndex((l) => l.text.includes(to)) : all.length;
    expect(start, `${file}: ${from}`).toBeGreaterThanOrEqual(0);
    expect(end, `${file}: ${to}`).toBeGreaterThan(start);
    const name = file.split("/").at(-1)!;
    const bad = all
      .slice(start, end)
      .filter(({ text }) => PAGE.test(text) && !OWN_SURFACE.test(text) && !ALLOWED.some((a) => a.file === name && text.includes(a.has)))
      .map(({ text, line }) => `${name}:${line}: ${text.trim().slice(0, 160)}`);
    expect(bad).toEqual([]);
  });

  it("each allowed line is still there (a stale entry would let a new line through)", () => {
    for (const a of ALLOWED) expect(readFileSync(join(ROOT, "apps/web/src/components", a.file), "utf8"), `${a.file}: ${a.why}`).toContain(a.has);
  });
});

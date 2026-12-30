import type { DesignDefinition, TypeRole, TypeSpec } from "./types";
import { typefaceFonts } from "./typefaces";

const role = (size: string, leading: string, weight: number, strong: number, tracking = "-0.01em"): TypeSpec => ({ family: "sans", size, leading, weight, strong, tracking, style: "normal" });

const TYPE: Record<TypeRole, TypeSpec> = {
  listTitle: role("1.25rem", "1.625rem", 500, 500, "-0.03em"),
  greeting: role("1.25rem", "1.625rem", 500, 500, "-0.03em"),
  listSubtitle: role("0.75rem", "1rem", 400, 500, "0em"),
  sectionLabel: role("0.75rem", "1rem", 400, 400, "0em"),
  nav: role("0.8125rem", "1.25rem", 400, 500),
  rowFrom: role("0.8125rem", "1.25rem", 500, 600),
  rowSubject: role("0.8125rem", "1.25rem", 400, 600),
  rowSnippet: role("0.8125rem", "1.25rem", 400, 400, "-0.005em"),
  readerSubject: role("1.75rem", "2.125rem", 500, 500, "-0.035em"),
  senderName: role("0.875rem", "1.25rem", 500, 600),
  body: role("0.9375rem", "1.65", 400, 600, "-0.005em"),
  compose: role("0.8125rem", "1.25rem", 500, 500),
};

/**
 * Prism (plan 585): glass over a quiet light. The list and the reader are clear panes with lit edges, floating apart on a
 * ground the palette's accents light softly; on a Mac the desktop shows through the sidebar. Geist, thin icons, large
 * light titles, roomy rows and long soft corners.
 */
export const prism: DesignDefinition = {
  id: "prism",
  palette: { light: "prism-light", dark: "prism-dark" },
  vibrancy: true,
  fonts: { ...typefaceFonts("geist"), features: '"kern"' },
  weights: { semibold: 500, bold: 600 },
  controlText: "0.8125rem",
  text: {
    "2xs": ["0.6875rem", "0.9375rem"],
    xs: ["0.75rem", "1rem"],
    sm: ["0.8125rem", "1.125rem"],
    base: ["0.875rem", "1.375rem"],
    md: ["0.9375rem", "1.375rem"],
    lg: ["1.0625rem", "1.5rem"],
    xl: ["1.5rem", "2rem"],
  },
  // 6 badges · 10 fields and menu rows · 12 buttons · 14 drafts · 16 panes · 20 dialogs
  radius: { sm: "0.375rem", md: "0.625rem", lg: "0.75rem", xl: "0.875rem", "2xl": "1rem", "3xl": "1.25rem", "4xl": "1.5rem" },
  tracking: { tight: "-0.015em", display: "-0.03em", base: "-0.005em", wide: "0.025em" },
  type: TYPE,
  icon: { stroke: 1.25, toolbar: 1.25, nav: 16 },
  layout: { sidebar: "224px", listMin: "340px", listMax: "min(400px, 0.32 * var(--shell-w, 100vw))", paneGap: 8, readerMin: 348, readerMax: "704px", readerPadX: "2rem", rowRadius: "0.75rem", navRadius: "0.625rem", navHeight: "2rem", sidebarPad: "0.625rem", navSectionGap: "1.25rem", navSectionHeight: "1.375rem", cardRadius: "1rem", commandRadius: "0.625rem" },
  rows: { comfortable: 82, compact: 34, wide: 40, results: 76 },
  avatar: { row: 0, rowCompact: 0, rowWide: 0, message: 28, collapsed: 28, senderCard: 0 },
  surfaces: { draft: "card", inboxCount: "muted", cta: "pill", card: "outline", depth: "glass", material: "glass", readRow: "ink" },
  variants: {
    compose: "sidebar-pill",
    listHeader: "display",
    search: "field",
    quickFilters: "menu",
    row: "classic",
    readerHeader: "classic",
    replyAction: "pill",
  },
};

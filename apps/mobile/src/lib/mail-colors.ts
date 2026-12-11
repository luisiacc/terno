import type { Palette } from "../theme";
import type { MailColors } from "./reader-protocol";

/**
 * Plan 397 §3: the reader's colors for mail (the desktop's mailColors): themed mail takes the page's own, paper is the
 * desktop's mail-paper, mail-ink and mail-link (plan 158: in dark, paper in low light rather than the brightest thing on
 * screen). Opaque hex only: the dark conversion reads them as colors.
 */
const PAPER = {
  light: { bg: "#ffffff", fg: "#1d1f24", quiet: "#1d1f24", link: "#2f58c8", mark: "#f3b94c", card: "#ffffff", border: "#e3e2de" },
  dark: { bg: "#dfdedb", fg: "#1d1f24", quiet: "#1d1f24", link: "#2f58c8", mark: "#f3b94c", card: "#dfdedb", border: "#c9c8c4" },
} as const satisfies Record<string, MailColors>;

export function mailColors(p: Palette, dark: boolean): { themed: MailColors; paper: MailColors } {
  return {
    themed: { bg: p.bg, fg: p.inkRead, quiet: p.ink2, link: p.accent, mark: dark ? "#c68500" : "#f3b94c", card: p.cell, border: dark ? "#333333" : "#e3e2de" },
    paper: dark ? PAPER.dark : PAPER.light,
  };
}

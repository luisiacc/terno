/**
 * The phone's one style (plan 370): Atelier's palette in light and dark, from
 * docs/design/mobile/kit.css (oklch converted to sRGB hex; React Native takes hex).
 */
import { CATEGORY_COLORS, categoryColor } from "@terno/core";
import { createContext, createElement, useContext, type ReactNode } from "react";
import { Platform, useColorScheme } from "react-native";

export interface SwipeFills {
  read: string;
  archive: string;
  trash: string;
  /** back where it was: Restore, Not spam, Move to Inbox */
  back: string;
  /** plan 455: Star or Unstar */
  star: string;
  done: string;
  later: string;
  more: string;
}

/** white over each at least 5:1 (#1463D6 5.6, #8A3FD1 5.7, #D1281D 5.2, #1A7F37 5.1, #A35A00 5.2, #5856D6 5.7, #6E6E73 5.1) */
const SWIPE: SwipeFills = { read: "#1463D6", archive: "#8A3FD1", trash: "#D1281D", back: "#1A7F37", star: "#A35A00", done: "#1A7F37", later: "#5856D6", more: "#6E6E73" };

export type Palette = {
  bg: string;
  grouped: string;
  cell: string;
  ink: string;
  inkRead: string;
  ink2: string;
  ink3: string;
  hair: string;
  /** a list of cards' page (plan 454: conversations as cards): deeper than `grouped`, so a white card stands off it */
  canvas: string;
  /** a conversation's card on `canvas` */
  card: string;
  /** the card's faint lift: light only, where the step from the page is small; none (null) in dark */
  cardShadow: string | null;
  /** a glass card's rim (Glow): a hairline of light around a see-through card; none (null) on an opaque one */
  cardEdge: string | null;
  /** a hairline between conversations (the owner, 2026-12-13): fainter than `hair`, there to part the rows, not to draw boxes; halved again 2026-12-14 (plan 454) */
  rowHair: string;
  fill: string;
  /** plan 419: the chosen soft pill under accent ink (10:1 light, 6:1 dark) */
  pill: string;
  accent: string;
  /** the selected tab: the accent, brighter in light so it stands apart from the ink beside it (over 6:1 on the bar) */
  tab: string;
  onAccent: string;
  unread: string;
  ai: string;
  /** plan 427: a conversation row's count and date (the name is in the subject's ink since 2026-12-13): a step under it, AA on the row and its pressed fill (6.8 / 6.1:1 light, 9.5 / 7.5:1 dark) */
  byline: string;
  /** plan 427: a row's preview, the lightest of its three tones, AA on the row and its pressed fill (5.2 / 4.6:1 light, 6.0 / 4.7:1 dark) */
  snippet: string;
  /** What matters' sentences: calmer than the ink (plan 324's feed-sentence; kit.css --sentence), 5.4:1 light, 9:1 dark */
  sentence: string;
  /** a missed item's when (kit.css --danger), over 5:1 on the page */
  danger: string;
  /** a warm glyph (kit.css --star, Atelier's): a clear What matters' sun (plan 424) */
  star: string;
  /** plan 428: a search's words on a result row, under the ink at semibold (the desktop's star tint, opaque): 13:1 light, 8.5:1 dark */
  mark: string;
  /**
   * The swipe actions' fills, under white words: iOS Mail's own hues (Read blue, Archive purple, Delete red, Done green,
   * Later indigo, More grey), each deepened until white reads over 5:1. The same in light and dark, as iOS's are.
   */
  swipe: SwipeFills;
  /** under a sheet */
  scrim: string;
  /**
   * A model's words (plan 181's "Whisper", as the desktop's ai-card): no edge, a breath of fill. Light: the tint
   * (kit.css --tint) at 65 %; dark: the accent's 5 % wash.
   */
  aiCard: string;
  /** a pill on an AI card (kit.css .ai-card .pill): the page in light, a lift of white in dark */
  aiPill: string;
  /** Terno's app icon's blue (brand/terno-icon.svg), the same in both modes: the tile under the white mark on Welcome */
  brand: string;
  /** category and account marks, c1…c8 */
  marks: readonly string[];
  /** a person's avatar: their color as ink on a faint tint of it (owner, 2026-12-10) */
  avatars: readonly (readonly [tint: string, ink: string])[];
};

const light: Palette = {
  bg: "#ffffff",
  grouped: "#f6f5f2",
  cell: "#ffffff",
  canvas: "#f1f0ec",
  card: "#ffffff",
  cardShadow: "#1d1c1a14",
  cardEdge: null,
  ink: "#1d1c1a",
  inkRead: "#2e2c29",
  ink2: "#5e5b53",
  ink3: "#5e5b5399",
  hair: "#1d1c1a1f",
  rowHair: "#1d1c1a09",
  fill: "#f3f2ef",
  pill: "#e4ebf3",
  accent: "#1e3553",
  tab: "#245da5",
  onAccent: "#ffffff",
  unread: "#1e3553",
  byline: "#5e5b53",
  snippet: "#706d64",
  ai: "#4668e2",
  sentence: "#6c6a62",
  danger: "#c13e2e",
  star: "#b56439",
  mark: "#ecd8ce",
  swipe: SWIPE,
  scrim: "#00000052",
  aiCard: "#f2f1eea6",
  aiPill: "#ffffff",
  brand: "#3A86FF",
  marks: ["#b35660", "#ad7130", "#6f834d", "#5b7f5a", "#4a7c84", "#86563b", "#7d6a92", "#77746d"],
  avatars: [
    ["#b4666d1c", "#7c3c42"], ["#a9733a1c", "#744711"], ["#728b451c", "#475b1d"], ["#5990591c", "#305f31"],
    ["#1390a01c", "#005f6d"], ["#b06d471c", "#794220"], ["#8f70b01c", "#5f447a"], ["#8380781c", "#55524b"],
  ],
};

const dark: Palette = {
  bg: "#171717",
  grouped: "#101010",
  cell: "#202020",
  canvas: "#0d0d0d",
  card: "#1e1e1e",
  cardShadow: null,
  cardEdge: null,
  ink: "#ededed",
  inkRead: "#dadada",
  ink2: "#aaaaaa",
  ink3: "#aaaaaa99",
  hair: "#ffffff1c",
  rowHair: "#ffffff0a",
  fill: "#2b2b2b",
  pill: "#1f303a",
  accent: "#4bb6f2",
  tab: "#4bb6f2",
  onAccent: "#161616",
  unread: "#4bb6f2",
  byline: "#bdbdbd",
  snippet: "#959595",
  ai: "#7498ff",
  sentence: "#b8b8b8",
  danger: "#f76d6e",
  star: "#f3b94c",
  mark: "#4e4024",
  swipe: SWIPE,
  scrim: "#0000008a",
  aiCard: "#4bb6f20d",
  aiPill: "#ffffff17",
  brand: "#3A86FF",
  marks: ["#ea8189", "#ebb25f", "#9ac86d", "#62c197", "#64c2cc", "#c39277", "#cd85d8", "#9a9fa5"],
  avatars: [
    ["#e3909629", "#fab6ba"], ["#d79e6529", "#efc093"], ["#9cb66f29", "#bed49b"], ["#84bc8229", "#abd9aa"],
    ["#51bccd29", "#8ad9e7"], ["#de987129", "#f6bc9c"], ["#ba9add29", "#d7bef4"], ["#aeaba229", "#cdcac2"],
  ],
};

export const palettes = { light, dark } as const;

/**
 * Glow (an exploration, 2026-12-21): the tab screens on a soft field of colored light, their conversations on glass cards
 * that let it through, as Alyx's single view. One switch while it's explored; off, nothing here is read.
 */
export const GLOW = true;

/** one soft light of the field: a color, its middle (fractions of the screen) and reach (of its longer side), its strength */
export interface AuroraLight {
  color: string;
  x: number;
  y: number;
  r: number;
  strength: number;
}

/** the field under Glow's screens: a ground and the lights on it, warm at the top where the eye starts */
export interface Aurora {
  base: string;
  lights: readonly AuroraLight[];
}

export const auroras: { light: Aurora; dark: Aurora } = {
  light: {
    base: "#f5f2f4",
    lights: [
      { color: "#ffc9a8", x: 0.12, y: 0.04, r: 0.62, strength: 0.75 },
      { color: "#f8bfd9", x: 0.95, y: 0.22, r: 0.55, strength: 0.55 },
      { color: "#d2c8ff", x: 0.1, y: 0.58, r: 0.6, strength: 0.5 },
      { color: "#bcd6ff", x: 0.9, y: 0.78, r: 0.58, strength: 0.55 },
      { color: "#ffd9bd", x: 0.4, y: 1.02, r: 0.5, strength: 0.6 },
    ],
  },
  dark: {
    base: "#0b0908",
    lights: [
      { color: "#a2441a", x: 0.08, y: 0.02, r: 0.62, strength: 0.55 },
      { color: "#7a2e12", x: 0.98, y: 0.36, r: 0.5, strength: 0.42 },
      { color: "#45215e", x: 0.12, y: 0.6, r: 0.52, strength: 0.48 },
      { color: "#16305e", x: 0.86, y: 0.86, r: 0.58, strength: 0.5 },
      { color: "#5a2a12", x: 0.42, y: 1.0, r: 0.45, strength: 0.4 },
    ],
  },
};

/**
 * Glow's palettes: the lists' page is the field itself (transparent: the field is drawn under every tab screen), a card is
 * glass, white or smoke over it with a rim of light, and needs no lift. The words keep their tones: each is still over
 * 4.5:1 on a card over the field's brightest (light) and warmest (dark) light.
 */
const glowLight: Palette = { ...light, canvas: "transparent", card: "#ffffffad", cardShadow: null, cardEdge: "#ffffffe0" };
const glowDark: Palette = { ...dark, canvas: "transparent", card: "#1d1a18b3", cardShadow: null, cardEdge: "#ffffff17" };

/** The phone's shared measures (Neon's review, 10): rows, faces and the bars every screen sits between. */
export const metrics = {
  /** a row's side margin, as iOS's lists */
  gutter: 20,
  /** a face (avatar, a line's mark) */
  face: 40,
  /** where a row's hairline starts: under the text, past the face (gutter + face + 12) */
  hairInset: 72,
  /** a card's text from its edge (plan 454): the unread dot sits in this margin */
  cardInset: 16,
  /**
   * The tab bar's height over the safe area's bottom inset: UIKit's 49 (the floating iOS 26 bar sits on the inset), or
   * Material 3's 80 dp navigation bar, which pads itself for the gesture area edge to edge (plan 384, Neon 7)
   */
  tabBar: Platform.OS === "android" ? 80 : 49,
  /** words on a filled swipe action, over 5:1 on each of `swipe`'s fills */
  onFill: "#ffffff",
} as const;

/** a page drawn in one scheme whatever the system's (plan 421: the Pro offer is always dark) */
const LockedScheme = createContext<"light" | "dark" | null>(null);

export function SchemeLock({ scheme, children }: { scheme: "light" | "dark"; children: ReactNode }) {
  return createElement(LockedScheme.Provider, { value: scheme }, children);
}

/** the scheme this view is drawn in: a `SchemeLock`'s, else the system's */
export function useScheme(): "light" | "dark" {
  const system = useColorScheme();
  return useContext(LockedScheme) ?? (system === "dark" ? "dark" : "light");
}

export function usePalette(): Palette {
  const dim = useScheme() === "dark";
  if (GLOW) return dim ? glowDark : glowLight;
  return dim ? dark : light;
}

/** Glow's field in this view's scheme */
export function useAurora(): Aurora {
  return auroras[useScheme()];
}

/** A category's or account's mark in this palette (CATEGORY_COLORS' order is the marks' c1…c8) */
export const markOf = (p: Palette, color: unknown): string => p.marks[CATEGORY_COLORS.indexOf(categoryColor(color))] ?? p.ink2;

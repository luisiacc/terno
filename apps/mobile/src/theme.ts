/**
 * The phone's one style (plan 370): Atelier's palette in light and dark, from
 * docs/design/mobile/kit.css (oklch converted to sRGB hex; React Native takes hex).
 */
import { extraColor, type CalendarColor } from "@terno/client/calendar/colors";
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
  /** a word of a title in Terno's blue: the brand's, deep enough to read (5:1 on the page) */
  pop: string;
  /** always opaque, the quiet fill's color: under a website's icon, which covers the initials */
  plate: string;
  /** always opaque: a card, a pill or a floating button under a finger */
  pressed: string;
  /** the page's own color, always opaque: a flat bar's, and what floats over the page */
  ground: string;
  /** plan 530: the field of light this page is drawn on (Fun mode), its surfaces see-through; null on a plain page */
  field: Field | null;
  /** category and account marks, c1…c8 */
  marks: readonly string[];
  /** a person's avatar: their color as ink on a faint tint of it (owner, 2026-12-10) */
  avatars: readonly (readonly [tint: string, ink: string])[];
};

const light: Palette = {
  bg: "#ffffff",
  ground: "#ffffff",
  field: null,
  grouped: "#f6f5f2",
  cell: "#ffffff",
  canvas: "#f1f0ec",
  card: "#ffffff",
  cardShadow: "#1d1c1a14",
  ink: "#1d1c1a",
  inkRead: "#2e2c29",
  ink2: "#5e5b53",
  ink3: "#5e5b5399",
  hair: "#1d1c1a1f",
  rowHair: "#1d1c1a09",
  fill: "#f3f2ef",
  plate: "#f3f2ef",
  pressed: "#f3f2ef",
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
  pop: "#2568E6",
  marks: ["#b35660", "#ad7130", "#6f834d", "#5b7f5a", "#4a7c84", "#86563b", "#7d6a92", "#77746d"],
  avatars: [
    ["#b4666d1c", "#7c3c42"], ["#a9733a1c", "#744711"], ["#728b451c", "#475b1d"], ["#5990591c", "#305f31"],
    ["#1390a01c", "#005f6d"], ["#b06d471c", "#794220"], ["#8f70b01c", "#5f447a"], ["#8380781c", "#55524b"],
  ],
};

const dark: Palette = {
  bg: "#171717",
  ground: "#171717",
  field: null,
  grouped: "#101010",
  cell: "#202020",
  canvas: "#0d0d0d",
  card: "#1e1e1e",
  cardShadow: null,
  ink: "#ededed",
  inkRead: "#dadada",
  ink2: "#aaaaaa",
  ink3: "#aaaaaa99",
  hair: "#ffffff1c",
  rowHair: "#ffffff0a",
  fill: "#2b2b2b",
  plate: "#2b2b2b",
  pressed: "#2b2b2b",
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
  pop: "#5B9BFF",
  marks: ["#ea8189", "#ebb25f", "#9ac86d", "#62c197", "#64c2cc", "#c39277", "#cd85d8", "#9a9fa5"],
  avatars: [
    ["#e3909629", "#fab6ba"], ["#d79e6529", "#efc093"], ["#9cb66f29", "#bed49b"], ["#84bc8229", "#abd9aa"],
    ["#51bccd29", "#8ad9e7"], ["#de987129", "#f6bc9c"], ["#ba9add29", "#d7bef4"], ["#aeaba229", "#cdcac2"],
  ],
};

/** the filled key (`PrimaryButton`), Terno's blue in light and dark: white over its face from 4.7:1; its base, its lit edge and its glow */
export const KEY = { top: "#2A6DE8", bottom: "#1B55D0", base: "#123C9C", light: "#ffffff59", glow: "#2A6DE84d", ink: "#ffffff", font: "ui-rounded" } as const;

export const palettes = { light, dark } as const;

/** a soft light on What matters' field: its middle and reach as fractions of the screen (reach: of the longer side) */
export interface FieldLight {
  color: string;
  x: number;
  y: number;
  r: number;
  /** its opacity at the middle */
  strength: number;
}

/**
 * Fun mode (plan 530): What matters' field and the glass on it: the page lit in Terno's own blue, and a warm light
 * that comes up only with what's late. The panel is see-through, its tones held at AA over the brightest of both
 * (theme.test.ts).
 */
export interface Field {
  base: string;
  blue: readonly FieldLight[];
  /** Ask's: the blue, and the AI's violet across from it */
  ask: readonly FieldLight[];
  warm: readonly FieldLight[];
  panel: string;
  /** the panel's rim, and the hairlines between its rows */
  edge: string;
  hair: string;
  /** a row under a finger: darker in both modes, as a lighter one took Missed's red under AA */
  pressed: string;
}

export const fields: { light: Field; dark: Field } = {
  light: {
    base: "#f7f8fa",
    blue: [
      { color: "#3a86ff", x: 1, y: 0.2, r: 0.6, strength: 0.13 },
      { color: "#3a86ff", x: 0, y: 0.8, r: 0.6, strength: 0.16 },
    ],
    ask: [
      { color: "#3a86ff", x: 1, y: 0.2, r: 0.6, strength: 0.13 },
      { color: "#7a5cf0", x: 0, y: 0.8, r: 0.6, strength: 0.15 },
    ],
    warm: [{ color: "#f0813f", x: 0.1, y: 0, r: 0.6, strength: 0.24 }],
    panel: "#ffffffa6",
    edge: "#ffffffd9",
    hair: "#1d1c1a14",
    pressed: "#1d1c1a08",
  },
  dark: {
    base: "#0a0c10",
    blue: [
      { color: "#2a62bd", x: 1, y: 0.25, r: 0.6, strength: 0.34 },
      { color: "#2a62bd", x: 0, y: 0.8, r: 0.6, strength: 0.42 },
    ],
    ask: [
      { color: "#2a62bd", x: 1, y: 0.25, r: 0.6, strength: 0.34 },
      { color: "#5a3fc0", x: 0, y: 0.8, r: 0.6, strength: 0.42 },
    ],
    warm: [{ color: "#b04a1c", x: 0.1, y: -0.08, r: 0.6, strength: 0.65 }],
    panel: "#22252b66",
    edge: "#ffffff1f",
    hair: "#ffffff17",
    pressed: "#0000004d",
  },
};

/** Terno Pro's offer (plan 584, always dark): one faint light behind the AI's mark, the rest of the page left to the dark (the owner: "magical, not flashy") */
export const PRO_LIGHTS: readonly FieldLight[] = [{ color: "#6a6fd8", x: 0.84, y: 0.2, r: 0.42, strength: 0.27 }];

/**
 * The palettes of a page on the field (plan 530): the page and its fills let the light through, and the inks that were
 * near AA's edge on plain paper take a step toward the ink (theme.test.ts holds them over the light at its brightest). What
 * must stand off the light, a card and a search's mark, has a color of its own here.
 */
export const onField: { light: Palette; dark: Palette } = {
  light: { ...light, bg: "transparent", canvas: "transparent", ground: fields.light.base, field: fields.light, pill: "#c9dcf8", fill: "#ffffffb3", pressed: "#e0eafa", mark: "#e6c3ae", rowHair: fields.light.hair, hair: "#1d1c1a24", snippet: light.byline, sentence: light.byline, danger: "#a93224" },
  dark: { ...dark, bg: "transparent", canvas: "transparent", ground: fields.dark.base, field: fields.dark, fill: "#262a32b3", card: "#2c394d", pressed: "#222d3f", mark: "#6b5527", rowHair: fields.dark.hair, snippet: "#a8a8a8", danger: "#ff8586" },
};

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

/** Plan 530: whether this part of the app is drawn on the field (`FieldPage`) */
export const OnField = createContext(false);

/** plain again inside a page on the field: a conversation (its long-press preview is drawn in the list's tree) and a menu */
export function OffField({ children }: { children: ReactNode }) {
  return createElement(OnField.Provider, { value: false }, children);
}

export function usePalette(): Palette {
  const scheme = useScheme();
  return (useContext(OnField) ? onField : palettes)[scheme];
}

/** the field that goes with this palette, for a component that has the palette already */
export const fieldOf = (p: Palette): Field => p.field ?? (p === dark ? fields.dark : fields.light);

/** A category's or account's mark in this palette (CATEGORY_COLORS' order is the marks' c1…c8) */
export const markOf = (p: Palette, color: unknown): string => p.marks[CATEGORY_COLORS.indexOf(categoryColor(color))] ?? p.ink2;

export const calendarMark = (p: Palette, color: CalendarColor): string => extraColor(color)?.[p === dark ? 1 : 0] ?? markOf(p, color);

import type { BuiltinThemeId, DesignId, FontId, ThemeMode } from "@terno/core";
import type { DepthId } from "./depth";
import type { MaterialId } from "./material";

/**
 * A design (plan 15): typography, shape, density and a closed set of
 * structural variants. Colors live in palettes (themes/registry.ts); a design
 * only names the pair "Style colors" uses. Nothing here is optional, so a new
 * design has to decide every value, and every variant value must be handled
 * by the components that switch on it (lib/design.ts `variant()`).
 */
export interface DesignDefinition {
  id: DesignId;
  /** the palettes "Style colors" means */
  palette: Record<ThemeMode, BuiltinThemeId>;
  /** may the macOS sidebar show the window's vibrancy (ANDed with the palette's own flag) */
  vibrancy: boolean;
  fonts: {
    /** the catalog font the stacks and faces come from (typefaces.ts; plan 245: what a user's choice replaces); "local": a family installed on the computer (plan 248) */
    typeface: FontId | "local";
    /** plan 248: that family's name, when typeface is "local" */
    family?: string;
    /** the UI font stack */
    sans: string;
    /** titles: the list title, the greeting, the reader subject, section labels where a design wants them */
    display: string;
    /** font-feature-settings for the whole UI */
    features: string;
    /** the faces to have loaded before this design paints (CSS font shorthands; empty: system fonts) */
    faces: readonly string[];
  };
  /** what font-semibold and font-bold draw (plan 137: a design may cap them) */
  weights: { semibold: number; bold: number };
  /** small buttons' and toggles' text (rem) */
  controlText: string;
  /** the shared dense scale, as [size, line height] (rem): utilities like text-sm read these */
  text: Record<TextStep, readonly [string, string]>;
  /** the radius ladder (utilities rounded-sm … rounded-4xl) */
  radius: Record<RadiusStep, string>;
  tracking: {
    tight: string;
    display: string;
    /** the whole UI's letter spacing, under the roles and tracking-* utilities */
    base: string;
    /** tracking-wide: small uppercase labels and verification codes */
    wide: string;
  };
  /** where designs actually differ in type: components use `type-<role>` (and `type-<role>-strong` for the emphasized weight) */
  type: Record<TypeRole, TypeSpec>;
  icon: {
    /** icon line weight everywhere, on the 24-unit grid as drawn at 16 px (1.5 → a 1 px line at any size) */
    stroke: number;
    /** the reader toolbar's */
    toolbar: number;
    /** a sidebar item's icon and its slot (px): the text line and the section labels stay on one line at any size */
    nav: number;
  };
  layout: {
    /** grid: the sidebar's width and the list column's min/max */
    sidebar: string;
    listMin: string;
    listMax: string;
    /** between the panes, and between them and the window (px; plan 250): lib/panes.ts takes it out of the reader's room */
    paneGap: number;
    /** the narrowest the reader gets when the user widens the sidebar or the list (px; plan 21): its toolbar still fits */
    readerMin: number;
    /** the reader's column and its side padding */
    readerMax: string;
    readerPadX: string;
    /** the selection/hover shape of a list row and a sidebar item */
    rowRadius: string;
    navRadius: string;
    /** a sidebar item's height */
    navHeight: string;
    /** the sidebar's side inset: its rows' fill stops this far from the edge */
    sidebarPad: string;
    /** a sidebar section: the space above its label, and the label's own line */
    navSectionGap: string;
    navSectionHeight: string;
    /** the corners of a group of rows on a card (Settings' groups, the snippet editor) */
    cardRadius: string;
    /** a command list's rows (the palette, the category picker): its panel is these plus their 8 px inset */
    commandRadius: string;
  };
  /** list row heights in px: the virtualizer reads these; `wide` is the one-line row of the List layout's full-width list at comfortable density (plan 24); `results` a search's comfortable row (plan 158: the same row, closer together, more of them to compare) */
  rows: Record<"comfortable" | "compact" | "wide" | "results", number>;
  /** avatar sizes in px (0: none); `rowWide` goes with `rows.wide` */
  avatar: { row: number; rowCompact: number; rowWide: number; message: number; collapsed: number; senderCard: number };
  surfaces: {
    /** the inline draft's surface */
    draft: "tint" | "outline" | "card";
    /** the inbox's unread count in the sidebar: quiet, or in the unread color */
    inboxCount: "muted" | "unread";
    /** a button with words on it: the control's corners, or a pill */
    cta: "control" | "pill";
    /** a group of rows: on the tint, outlined on its surface, or raised on the card's fill (plan 208) */
    card: "tint" | "outline" | "raised";
    /** how controls stand: today's light touch, or raised and recessed (plan 208, designs/depth.ts) */
    depth: DepthId;
    /** what the shell is made of: solid cards, or glass over a lit ground (plan 584, designs/material.ts) */
    material: MaterialId;
    /** a read row's sender and subject: in the row's ink, or a step back toward the quiet ink (`row-read`), so unread
     * rows stand out by ink as well as weight and the dot (plan 208, after relief-r03) */
    readRow: "ink" | "soft";
  };
  variants: DesignVariants;
}

export const TEXT_STEPS = ["2xs", "xs", "sm", "base", "md", "lg", "xl"] as const;
export type TextStep = (typeof TEXT_STEPS)[number];

export const RADIUS_STEPS = ["sm", "md", "lg", "xl", "2xl", "3xl", "4xl"] as const;
export type RadiusStep = (typeof RADIUS_STEPS)[number];

export const TYPE_ROLES = [
  "listTitle",
  "greeting",
  "listSubtitle",
  "sectionLabel",
  "nav",
  "rowFrom",
  "rowSubject",
  "rowSnippet",
  "readerSubject",
  "senderName",
  "body",
  "compose",
] as const;
export type TypeRole = (typeof TYPE_ROLES)[number];

export interface TypeSpec {
  family: "sans" | "display";
  /** rem */
  size: string;
  /** unitless or rem */
  leading: string;
  weight: number;
  /** the emphasized weight (unread, active) */
  strong: number;
  tracking: string;
  style: "normal" | "italic";
}

/** The structural variants (plan 15 §3.3). Adding a value is a compile error until every `variant()` map handles it. */
export interface DesignVariants {
  /** where "new message" lives */
  compose: "list-header" | "sidebar-outline" | "sidebar-pill" | "sidebar-row";
  /** the list header's title area: a compact title, a display title, or a display title with the Inbox's greeting in its subtitle */
  listHeader: "title" | "display" | "greeting";
  /** search: always a field, or a button that opens one */
  search: "field" | "button";
  /** quick filters: the filter button's menu, or chips under the header */
  quickFilters: "menu" | "chips";
  /** the list row's layout */
  row: "classic" | "avatar" | "large-avatar";
  /** the reader's header above the conversation */
  readerHeader: "classic" | "chips-display" | "sender-card";
  /** the reader toolbar's Reply: on the control's corners, or a pill with its key */
  replyAction: "control" | "pill";
}

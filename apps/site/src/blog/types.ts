import type { ShotName } from "../parts/shot";

/** High-level content clusters from the 100-article SEO plan (plan 361). */
export type BlogClusterId = "triage" | "what-matters" | "search" | "agents" | "privacy" | "writing" | "providers" | "workflows" | "platforms";

export interface BlogCluster {
  id: BlogClusterId;
  name: string;
  summary: string;
}

export const BLOG_CLUSTERS: readonly BlogCluster[] = [
  { id: "triage", name: "Triage & rules", summary: "Clearing clutter, archiving similar mail, and keeping automated noise out." },
  { id: "what-matters", name: "What needs you", summary: "Tracking open replies, promises, follow-ups, and plain-English answers." },
  { id: "search", name: "Search & speed", summary: "Finding messages, attachments, and sign-in codes without waiting." },
  { id: "agents", name: "AI agents & MCP", summary: "Connecting Claude Code, Codex, and local tools to your email safely." },
  { id: "privacy", name: "Privacy", summary: "Local-first storage, direct sync, and knowing who can read your mail." },
  { id: "writing", name: "Writing & shortcuts", summary: "Snippets, keyboard navigation, and faster everyday replies." },
  { id: "providers", name: "Provider setup", summary: "Verified IMAP, SMTP, and sign-in guides for major email services." },
  { id: "workflows", name: "Role workflows", summary: "Practical inbox routines, filters, and snippets for different jobs." },
  { id: "platforms", name: "Mac, Linux & themes", summary: "Package installs, native builds, color themes, and safe switching." },
] as const;

export const clusterOf = (id: BlogClusterId): BlogCluster => BLOG_CLUSTERS.find((c) => c.id === id)!;

/** One visual callout drawn over a real app screenshot (coordinates in the shot's native width × height). */
export interface ShotCallout {
  /** Number shown in the pin badge and legend (1, 2, 3…). */
  n: number;
  /** Highlight box around the UI element being called out. */
  box: { x: number; y: number; w: number; h: number };
  /** Where the numbered pin sits; an arrow curves cleanly from the pin to the nearest edge of the box. */
  pin: { x: number; y: number };
  /** Target point on or beside the highlight box where the arrow head lands. */
  tip: { x: number; y: number };
  /** Short plain-English explanation shown in the readable legend underneath the screenshot. */
  label: string;
}

/** Real visual hero stage for Concept A · Editorial Paper (real app capture, real connector diagram, or real spec sheet). */
export type BlogHero =
  | { type: "shot"; name: ShotName; caption: string; callouts?: readonly ShotCallout[] }
  | { type: "agents-art"; caption: string }
  | { type: "spec"; title: string; subtitle: string; rows: readonly { label: string; value: string; note: string }[] };

export interface BlogFaq {
  q: string;
  /** Supports Rich inline syntax: **strong**, `code`, and [links](href). */
  a: string;
}

export type BlogBlock =
  | { type: "p"; text: string }
  | { type: "ul"; items: readonly string[] }
  | { type: "ol"; items: readonly string[] }
  | { type: "callout"; title: string; text: string }
  | { type: "table"; caption?: string; headers: readonly string[]; rows: readonly (readonly string[])[] }
  | { type: "code"; label?: string; code: string; copyable?: boolean }
  | { type: "keys"; items: readonly { keys: readonly string[]; join?: "chord" | "or"; label: string }[] }
  | { type: "shot"; name: ShotName; caption: string; wide?: boolean; narrow?: boolean; callouts?: readonly ShotCallout[] }
  | { type: "agents-art"; caption: string };

export interface BlogSection {
  id: string;
  heading: string;
  blocks: readonly BlogBlock[];
}

export interface BlogPost {
  slug: string;
  title: string;
  description: string;
  cluster: BlogClusterId;
  /** ISO date YYYY-MM-DD */
  publishedAt: string;
  /** ISO date YYYY-MM-DD */
  updatedAt: string;
  readMinutes: number;
  /** Shown as quiet typographic metadata when the core feature runs on AI (Pro, own key, or local model). */
  requiresAi?: boolean;
  /** Real visual hero stage rendered below the editorial headline. */
  hero: BlogHero;
  /** Answer-first 2-sentence summary right under the hero for both humans and AI search engines. */
  tldr: string;
  sections: readonly BlogSection[];
  faq: readonly BlogFaq[];
  /** Slugs of 2–3 closely related posts for contextual internal linking. */
  related: readonly string[];
}

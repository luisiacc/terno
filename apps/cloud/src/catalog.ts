import { AI_GUARD_MICROS, PRO_TIER, type PlansResponse, type ProInterval } from "@terno/cloud-protocol";
import { z } from "zod";
import type { Ctx } from "./context";

/**
 * Plan 308: Pro's plans, on the server: tiers (rank, offered, monthly AI limit, the amount at which a higher tier is
 * suggested, words in each language) and every product ever sold (its tier, interval and price, kept when retired). The
 * app reads what's offered (`GET /v1/plans`) when a Pro screen opens, and buys, upgrades and is limited by what's here,
 * so a tier, a price or a limit changes from the admin with no app update.
 *
 * With no rows, the default Pro stands in: the environment's products at $11.99 and $94.99 (plan 459), the $50 limit, no prompt, and
 * no words of its own (the app has Pro's). A row for `pro` replaces it; a Pro product the admin puts on sale replaces the
 * environment's for its interval (which stays known, retired).
 */

export interface TierCopy {
  name: string;
  tagline: string;
  benefits: string[];
}

export interface Tier {
  id: string;
  rank: number;
  offered: boolean;
  guardMicros: number;
  /** the month's AI spend from which the app is told to suggest a higher tier (null: never) */
  promptMicros: number | null;
  /** its words by language (`en`, `es`) */
  copy: Record<string, TierCopy>;
  updatedAt: number;
}

export interface Product {
  productId: string;
  tierId: string;
  interval: ProInterval;
  cents: number;
  currency: string;
  retiredAt: number | null;
}

export interface Catalog {
  tiers: Tier[];
  products: Product[];
  /** changes with any edit (a tier's, a product added or retired): what a checkout must have been shown */
  revision: number;
}

/** the languages a tier is worded in; an offered tier needs both (the admin refuses otherwise) */
export const CATALOG_LANGS = ["en", "es"] as const;

const copyEntry = z.object({
  name: z.string().trim().min(1).max(40),
  tagline: z.string().trim().max(200),
  benefits: z.array(z.string().trim().min(1).max(200)).max(12),
});
/** a tier's words as stored: what doesn't read as words is left out (plan 267: values in the app) */
export function parseCopy(raw: string): Record<string, TierCopy> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  const out: Record<string, TierCopy> = {};
  if (!value || typeof value !== "object") return out;
  for (const lang of CATALOG_LANGS) {
    const parsed = copyEntry.safeParse((value as Record<string, unknown>)[lang]);
    if (parsed.success) out[lang] = parsed.data;
  }
  return out;
}

/** the default Pro: what's sold before anyone touches the admin */
export const DEFAULT_PRO: Tier = { id: PRO_TIER, rank: 10, offered: true, guardMicros: AI_GUARD_MICROS, promptMicros: null, copy: {}, updatedAt: 0 };
const DEFAULT_CENTS: Record<ProInterval, number> = { month: 1199, year: 9499 };

/** the environment's Pro products, used while `pro` has none of its own */
function envProducts(env: Ctx["env"]): Product[] {
  const out: Product[] = [{ productId: env.CREEM_PRODUCT_ID, tierId: PRO_TIER, interval: "month", cents: DEFAULT_CENTS.month, currency: "USD", retiredAt: null }];
  if (env.CREEM_PRODUCT_ID_YEARLY) out.push({ productId: env.CREEM_PRODUCT_ID_YEARLY, tierId: PRO_TIER, interval: "year", cents: DEFAULT_CENTS.year, currency: "USD", retiredAt: null });
  return out;
}

interface TierRow {
  id: string;
  rank: number;
  offered: number;
  guard_micros: number;
  prompt_micros: number | null;
  copy: string;
  updated_at: number;
}
interface ProductRow {
  product_id: string;
  tier_id: string;
  interval: string;
  cents: number;
  currency: string;
  added_at: number;
  retired_at: number | null;
}

export const tierOf = (row: TierRow): Tier => ({ id: row.id, rank: row.rank, offered: row.offered === 1, guardMicros: row.guard_micros, promptMicros: row.prompt_micros, copy: parseCopy(row.copy), updatedAt: row.updated_at });

/** the statements that read the catalog: for a batch the caller already makes (the relay's access) */
export const catalogStatements = (db: D1Database) => [db.prepare("SELECT * FROM plan_tiers"), db.prepare("SELECT * FROM plan_products"), db.prepare("SELECT revision FROM plan_revision WHERE id = 1")] as const;

/** Codex code review #4: one more revision, in the batch of the edit it counts */
export const bumpRevision = (db: D1Database) => db.prepare("INSERT INTO plan_revision (id, revision) VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET revision = revision + 1");

/** The catalog from its rows, the defaults where they're missing. */
export function catalogFrom(env: Ctx["env"], tierRows: unknown[], productRows: unknown[], revisionRows: unknown[] = []): Catalog {
  const tiers = (tierRows as TierRow[]).map(tierOf);
  if (!tiers.some((t) => t.id === PRO_TIER)) tiers.push(DEFAULT_PRO);
  const products: Product[] = (productRows as ProductRow[]).flatMap((r) =>
    r.interval === "month" || r.interval === "year" ? [{ productId: r.product_id, tierId: r.tier_id, interval: r.interval, cents: r.cents, currency: r.currency, retiredAt: r.retired_at }] : [],
  );
  // the environment's Pro products stay known whatever the admin adds (their subscribers, resyncs and pending purchases);
  // each is on sale until the admin puts a Pro product of its own on sale for that interval
  for (const p of envProducts(env)) {
    if (products.some((q) => q.productId === p.productId)) continue;
    const replaced = products.some((q) => q.tierId === PRO_TIER && q.interval === p.interval && q.retiredAt === null);
    products.push(replaced ? { ...p, retiredAt: 0 } : p);
  }
  const revision = (revisionRows[0] as { revision?: number } | undefined)?.revision ?? 0;
  return { tiers: tiers.sort((a, b) => a.rank - b.rank), products, revision };
}

/** this request's catalog, read once (an admin edit reads it afresh: `forgetCatalog`) */
const loaded = new WeakMap<Ctx, Catalog>();
export async function catalogOf(c: Ctx): Promise<Catalog> {
  const had = loaded.get(c);
  if (had) return had;
  const [tiers, products, revision] = await c.env.DB.batch([...catalogStatements(c.env.DB)]);
  const cat = catalogFrom(c.env, tiers!.results, products!.results, revision!.results);
  loaded.set(c, cat);
  return cat;
}
/** the catalog this request already read (billing's statements are built after `catalogOf`); the defaults otherwise */
export const catalogRead = (c: Ctx): Catalog => loaded.get(c) ?? catalogFrom(c.env, [], []);
export const forgetCatalog = (c: Ctx) => loaded.delete(c);
export const rememberCatalog = (c: Ctx, cat: Catalog) => loaded.set(c, cat);

export const tierById = (cat: Catalog, id: string | null | undefined): Tier | null => cat.tiers.find((t) => t.id === (id ?? PRO_TIER)) ?? null;

/** the product on sale for a tier and interval (not retired), or null */
export const sellingProduct = (cat: Catalog, tierId: string, interval: ProInterval): Product | null => cat.products.find((p) => p.tierId === tierId && p.interval === interval && p.retiredAt === null) ?? null;

/** what a product of ours is: its tier and interval (retired ones too), or null when it isn't one */
export const productOf = (cat: Catalog, productId: string): Product | null => cat.products.find((p) => p.productId === productId) ?? null;

/** the tiers offered above this one, lowest first: where an upgrade goes */
export function higherOffered(cat: Catalog, tierId: string | null | undefined): Tier[] {
  const rank = tierById(cat, tierId)?.rank ?? DEFAULT_PRO.rank;
  return cat.tiers.filter((t) => t.offered && t.rank > rank);
}

/**
 * A tier's words in `lang` (else English). The default Pro has none of its own: `lang` is then "" and whoever shows it
 * words it (the app; plan 343's return page).
 */
export function tierWords(t: Tier, lang: string): { lang: string; copy: TierCopy } {
  const own = t.copy[lang];
  if (own) return { lang, copy: own };
  if (t.copy.en) return { lang: "en", copy: t.copy.en };
  return { lang: "", copy: { name: t.id === PRO_TIER ? "Pro" : t.id, tagline: "", benefits: [] } };
}

/** The catalog as the app reads it, in `lang` (else English): offered tiers only, and every tier's name. Never a product id. */
export function catalogResponse(cat: Catalog, lang: string): PlansResponse {
  const words = (t: Tier) => tierWords(t, lang);
  const price = (t: Tier, interval: ProInterval) => {
    const p = sellingProduct(cat, t.id, interval);
    return p ? { cents: p.cents, currency: p.currency } : null;
  };
  const tiers = cat.tiers
    .filter((t) => t.offered && (price(t, "month") || price(t, "year")))
    .map((t) => {
      const w = words(t);
      return { id: t.id, rank: t.rank, lang: w.lang, name: w.copy.name, tagline: w.copy.tagline, benefits: w.copy.benefits, month: price(t, "month"), year: price(t, "year") };
    });
  return { revision: cat.revision, tiers, known: cat.tiers.map((t) => ({ id: t.id, rank: t.rank, name: words(t).copy.name })) };
}

/** `GET /v1/plans?lang=`: public, the same for everyone, cached briefly; it carries nothing about who asks. */
export async function plans(c: Ctx): Promise<Response> {
  const lang = (CATALOG_LANGS as readonly string[]).includes(c.url.searchParams.get("lang") ?? "") ? c.url.searchParams.get("lang")! : "en";
  return new Response(JSON.stringify(catalogResponse(await catalogOf(c), lang)), {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=300" },
  });
}

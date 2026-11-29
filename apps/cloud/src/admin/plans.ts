/**
 * Plan 308: the admin's Plans page, the catalog's console. A tier (Pro, Pro+…): its rank, whether it's offered, its
 * monthly AI limit and the amount at which the app suggests a higher tier, and its words in English and Spanish. A
 * product: added only once Creem confirms it (test mode, active, recurring, the interval, its price and currency), and
 * retired rather than deleted (its subscribers stay known). Every save needs a reason and is logged with what it changed,
 * in the same batch. The app reads it when a Pro screen opens: no app update.
 */
import type { Ctx } from "../context";
import { bumpRevision, CATALOG_LANGS, catalogOf, forgetCatalog, sellingProduct, type Catalog, type Tier } from "../catalog";
import { CreemError } from "../creem";
import { dollars, href, html, time, type Html, type PageContent } from "./html";
import { AdminError } from "./actions";

export const PLAN_ACTIONS = ["tier_save", "product_add", "product_retire"] as const;
export type PlanAction = (typeof PLAN_ACTIONS)[number];

interface Input {
  get(name: string): string;
}

const TIER_ID = /^[a-z][a-z0-9_]{0,31}$/;
const PRODUCT_ID = /^prod_[A-Za-z0-9_]{4,64}$/;
/** a limit or a prompt amount, in whole or cent dollars, at most $1,000 a month */
function micros(raw: string, what: string): number {
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(raw)) throw new AdminError(`${what} must be an amount in dollars, like 50 or 12.50.`);
  const v = Math.round(Number(raw) * 1_000_000);
  if (v <= 0 || v > 1_000_000_000) throw new AdminError(`${what} must be more than $0 and at most $1,000.`);
  return v;
}

/** the words for one language from the form: a name, a tagline, benefits one per line */
function copyFrom(input: Input, lang: string) {
  const name = input.get(`${lang}_name`).slice(0, 40);
  const tagline = input.get(`${lang}_tagline`).slice(0, 200);
  const benefits = input
    .get(`${lang}_benefits`)
    .split("\n")
    .map((b) => b.trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, 12);
  return name ? { name, tagline, benefits } : null;
}

function log(c: Ctx, action: PlanAction, subject: string, reason: string, detail: Record<string, unknown>): D1PreparedStatement {
  return c.env.DB.prepare("INSERT INTO admin_actions (at, action, account_id, subject, reason, detail) VALUES (?, ?, NULL, ?, ?, ?) RETURNING id").bind(c.now, action, subject, reason, JSON.stringify(detail));
}

/** The plan actions; the log row's id, to show what was done. */
export async function runPlanAction(c: Ctx, name: PlanAction, input: Input, reason: string): Promise<number> {
  const db = c.env.DB;
  const cat = await catalogOf(c);
  let statements: D1PreparedStatement[];
  switch (name) {
    case "tier_save": {
      const id = input.get("tier");
      if (!TIER_ID.test(id)) throw new AdminError("A tier's id is lowercase letters, digits and _, starting with a letter (pro, pro_plus).");
      const rank = Number(input.get("rank"));
      if (!Number.isInteger(rank) || rank < -1000 || rank > 1000) throw new AdminError("Rank is a whole number (higher is more: Pro is 10).");
      const guard = micros(input.get("guard"), "The monthly AI limit");
      const prompt = input.get("prompt") ? micros(input.get("prompt"), "The upgrade prompt") : null;
      if (prompt !== null && prompt >= guard) throw new AdminError("The upgrade prompt has to come before the limit (a smaller amount).");
      const offered = input.get("offered") === "1";
      const copy: Record<string, unknown> = {};
      for (const lang of CATALOG_LANGS) {
        const words = copyFrom(input, lang);
        if (words) copy[lang] = words;
      }
      // an offered tier is worded in both languages (Pro has the app's own words when it has none here)
      if (offered && id !== "pro" && CATALOG_LANGS.some((l) => !copy[l])) throw new AdminError("An offered tier needs its name in English and in Spanish.");
      if (offered && !sellingProduct(cat, id, "month") && !sellingProduct(cat, id, "year")) throw new AdminError("Add a product for this tier first: an offered tier has to be buyable.");
      const before = cat.tiers.find((t) => t.id === id) ?? null;
      const after = { id, rank, offered, guardMicros: guard, promptMicros: prompt, copy };
      statements = [
        db
          .prepare(
            `INSERT INTO plan_tiers (id, rank, offered, guard_micros, prompt_micros, copy, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET rank = excluded.rank, offered = excluded.offered, guard_micros = excluded.guard_micros, prompt_micros = excluded.prompt_micros, copy = excluded.copy, updated_at = excluded.updated_at`,
          )
          .bind(id, rank, offered ? 1 : 0, guard, prompt, JSON.stringify(copy), c.now),
        log(c, "tier_save", id, reason, { before, after }),
      ];
      break;
    }
    case "product_add": {
      const tier = input.get("tier");
      const interval = input.get("interval");
      const productId = input.get("product");
      if (!cat.tiers.some((t) => t.id === tier)) throw new AdminError("Save the tier first, then add its products.");
      if (interval !== "month" && interval !== "year") throw new AdminError("Pick monthly or yearly.");
      if (!PRODUCT_ID.test(productId)) throw new AdminError("That isn't a Creem product id (prod_…).");
      if (cat.products.some((p) => p.productId === productId)) throw new AdminError("That product is already in the catalog.");
      let product;
      try {
        product = await c.creem.getProduct(productId);
      } catch (error) {
        if (!(error instanceof CreemError)) throw error;
        throw new AdminError(error.status === 404 ? "Creem has no such product in test mode." : "Creem couldn't be reached. Try again.");
      }
      const period = interval === "month" ? "every-month" : "every-year";
      if (product.id !== productId || !["test", "sandbox"].includes(product.mode)) throw new AdminError("That product isn't one of Creem's test mode.");
      if (product.status !== "active") throw new AdminError("That product isn't active in Creem.");
      if (product.billing_type !== "recurring" || product.billing_period !== period) throw new AdminError(`That product isn't billed ${interval === "month" ? "monthly" : "yearly"} in Creem.`);
      if (product.price <= 0) throw new AdminError("That product has no price in Creem.");
      const replaced = sellingProduct(cat, tier, interval);
      statements = [
        // the one on sale for this tier and interval is retired (kept: its subscribers stay known); a product from the
        // environment (Pro's defaults) gets a row so it stays known as retired
        ...(replaced
          ? [
              db
                .prepare("INSERT INTO plan_products (product_id, tier_id, interval, cents, currency, added_at, retired_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6) ON CONFLICT(product_id) DO UPDATE SET retired_at = ?6")
                .bind(replaced.productId, replaced.tierId, replaced.interval, replaced.cents, replaced.currency, c.now),
            ]
          : []),
        db.prepare("INSERT INTO plan_products (product_id, tier_id, interval, cents, currency, added_at, retired_at) VALUES (?, ?, ?, ?, ?, ?, NULL)").bind(productId, tier, interval, product.price, product.currency.toUpperCase(), c.now),
        log(c, "product_add", tier, reason, { product: productId, interval, cents: product.price, currency: product.currency.toUpperCase(), replaced: replaced?.productId ?? null }),
      ];
      break;
    }
    case "product_retire": {
      const productId = input.get("product");
      const p = cat.products.find((q) => q.productId === productId);
      if (!p || p.retiredAt !== null) throw new AdminError("That product isn't on sale.");
      statements = [
        db
          .prepare("INSERT INTO plan_products (product_id, tier_id, interval, cents, currency, added_at, retired_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6) ON CONFLICT(product_id) DO UPDATE SET retired_at = ?6")
          .bind(p.productId, p.tierId, p.interval, p.cents, p.currency, c.now),
        log(c, "product_retire", p.tierId, reason, { product: productId, interval: p.interval }),
      ];
      break;
    }
  }
  // the revision moves with the edit, in its batch (the log row stays last: its id is the answer)
  const results = await db.batch<{ id: number }>([bumpRevision(db), ...statements]);
  forgetCatalog(c);
  const id = results.at(-1)?.results[0]?.id;
  if (id === undefined) throw new AdminError("Nothing was saved.");
  return id;
}

// ---- the page

const field = (label: string, input: Html, hint?: string) => html`<label>${label}${input}${hint ? html`<span class="muted small">${hint}</span>` : ""}</label>`;
const amount = (m: number | null) => (m === null ? "" : String(m / 1_000_000));

function tierForm(t: Tier | null, done: string): Html {
  const id = t?.id ?? "";
  const words = (lang: string) => t?.copy[lang];
  return html`<form method="post" action="/admin/action">
    <input type="hidden" name="action" value="tier_save"><input type="hidden" name="back" value="${done}">
    ${t ? html`<input type="hidden" name="tier" value="${id}">` : field("Id", html`<input name="tier" required pattern="[a-z][a-z0-9_]{0,31}" placeholder="pro_plus">`, "Lowercase, never changes: it's in subscribers' tokens.")}
    ${field("Rank", html`<input name="rank" type="number" required value="${t?.rank ?? 20}">`, "Higher is more: Pro is 10.")}
    ${field("Monthly AI limit ($)", html`<input name="guard" required inputmode="decimal" value="${amount(t?.guardMicros ?? 50_000_000)}">`, "What a subscriber's AI may cost Terno in a month; AI pauses until the next month past it.")}
    ${field("Suggest a higher tier at ($)", html`<input name="prompt" inputmode="decimal" value="${amount(t?.promptMicros ?? null)}" placeholder="never">`, "Past this, the app suggests the next tier up (when one is offered). Empty: never.")}
    <label class="inline"><input type="checkbox" name="offered" value="1" ${t?.offered ? "checked" : ""}> Offered (shown and sold)</label>
    ${CATALOG_LANGS.map(
      (lang) => html`<fieldset><legend>${lang === "en" ? "English" : "Spanish"}</legend>
        ${field("Name", html`<input name="${lang}_name" maxlength="40" value="${words(lang)?.name ?? ""}">`)}
        ${field("Tagline", html`<input name="${lang}_tagline" maxlength="200" value="${words(lang)?.tagline ?? ""}">`)}
        ${field("Benefits, one per line", html`<textarea name="${lang}_benefits" rows="5">${(words(lang)?.benefits ?? []).join("\n")}</textarea>`)}
      </fieldset>`,
    )}
    <label>Reason (goes to the log)<input name="reason" required minlength="3" maxlength="500"></label>
    <button type="submit" class="primary">${t ? "Save" : "Add tier"}</button>
  </form>`;
}

export function plansPage(cat: Catalog, notice: Html | null): PageContent {
  const products = (t: Tier) => cat.products.filter((p) => p.tierId === t.id);
  return {
    title: "Plans",
    body: html`<h1>Plans</h1>
      <p class="muted">What Pro sells, read by the app when a Pro screen opens: a change here needs no app update. The monthly AI limit applies to every subscriber of the tier at once; the upgrade prompt shows only once a higher tier is offered. Creem's test mode, as the rest of this admin.</p>
      ${notice ?? ""}
      ${cat.tiers.map(
        (t) => html`<h2>${t.copy.en?.name ?? t.id} <span class="muted mono">${t.id}</span> ${t.offered ? html`<span class="pill good">Offered</span>` : html`<span class="pill">Not offered</span>`}</h2>
          <p class="muted">Rank ${t.rank} · limit ${dollars(t.guardMicros)} a month · ${t.promptMicros === null ? "no upgrade prompt" : html`upgrade suggested at ${dollars(t.promptMicros)}`}${t.updatedAt === 0 ? " · the built-in default (no row yet)" : html` · saved ${time(t.updatedAt)}`}</p>
          <table><thead><tr><th>Product</th><th>Billed</th><th class="num">Price</th><th>State</th><th></th></tr></thead><tbody>${products(t).map(
            (p) => html`<tr><td class="mono">${p.productId}</td><td>${p.interval === "month" ? "Monthly" : "Yearly"}</td><td class="num">${p.currency} ${(p.cents / 100).toFixed(2)}</td><td>${p.retiredAt === null ? html`<span class="good">On sale</span>` : html`<span class="muted">Retired</span>`}</td><td>${
              p.retiredAt === null
                ? html`<details class="action"><summary>Retire</summary><form method="post" action="/admin/action"><input type="hidden" name="action" value="product_retire"><input type="hidden" name="back" value="plans"><input type="hidden" name="product" value="${p.productId}"><label>Reason<input name="reason" required minlength="3" maxlength="500"></label><button type="submit" class="danger">Retire</button></form></details>`
                : ""
            }</td></tr>`,
          )}</tbody></table>
          <div class="actions">
            <details class="action"><summary>Edit ${t.id}</summary>${tierForm(t, "plans")}</details>
            <details class="action"><summary>Add a product to ${t.id}</summary><form method="post" action="/admin/action">
              <input type="hidden" name="action" value="product_add"><input type="hidden" name="back" value="plans"><input type="hidden" name="tier" value="${t.id}">
              ${field("Creem product id", html`<input name="product" required pattern="prod_[A-Za-z0-9_]{4,64}" placeholder="prod_…">`, "Made in Creem's dashboard first. Its price, currency and billing are read from Creem.")}
              <label>Billed<select name="interval"><option value="month">Monthly</option><option value="year">Yearly</option></select></label>
              <label>Reason (goes to the log)<input name="reason" required minlength="3" maxlength="500"></label>
              <button type="submit" class="primary">Add product</button>
            </form></details>
          </div>`,
      )}
      <h2>Add a tier</h2>
      <div class="actions"><details class="action"><summary>New tier</summary>${tierForm(null, "plans")}</details></div>`,
  };
}

export async function plansView(c: Ctx): Promise<Catalog> {
  return catalogOf(c);
}

export const plansHref = (done?: number) => href("/admin/plans", { done });

/**
 * Plan 308: the admin's Plans page, the catalog's console, in plain words (the owner, 2026-11-29: "make them more
 * intuitive… like wth is 'rank'"). Each plan is a card that answers what the owner asks of it: what it costs, how much AI
 * it includes, when subscribers are asked to upgrade, what customers read, and whether it's on sale. Plans are listed
 * smallest to biggest and moved with Move up / Move down (the stored rank is never shown). Each change is its own small
 * form and action, checked and logged with what it changed in the same batch; a note for the log is optional.
 *
 * A price is a Creem product: added only once Creem confirms it (this environment's mode, plan 340; active, recurring, the interval, its price
 * and currency), and taken off sale rather than deleted (whoever pays it keeps it). The app reads the catalog when a Pro
 * screen opens: no app update.
 */
import type { Ctx } from "../context";
import { bumpRevision, CATALOG_LANGS, catalogOf, forgetCatalog, sellingProduct, type Catalog, type Product, type Tier, type TierCopy } from "../catalog";
import { liveBilling, creemModeOk } from "../config";
import { CreemError } from "../creem";
import { dollars, href, html, type Html, type PageContent } from "./html";
import { AdminError } from "./actions";

export const PLAN_ACTIONS = ["plan_add", "plan_ai", "plan_words", "plan_sale", "plan_move", "product_add", "product_retire"] as const;
export type PlanAction = (typeof PLAN_ACTIONS)[number];

/** how each shows in the log and in the note after it's done */
export const PLAN_ACTION_NAMES: Record<PlanAction, string> = {
  plan_add: "Added a plan",
  plan_ai: "Changed a plan's AI allowance",
  plan_words: "Changed what customers read",
  plan_sale: "Changed what's on sale",
  plan_move: "Changed the order of the plans",
  product_add: "Added a price",
  product_retire: "Stopped selling a price",
};

interface Input {
  get(name: string): string;
}

const PRODUCT_ID = /^prod_[A-Za-z0-9_]{4,64}$/;
/** a ceiling or a nudge amount, in whole or cent dollars, at most $1,000 a month */
function micros(raw: string, what: string): number {
  const clean = raw.trim().replace(/^\$/, "");
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(clean)) throw new AdminError(`${what} must be an amount in dollars, like 50 or 12.50.`);
  const v = Math.round(Number(clean) * 1_000_000);
  if (v <= 0 || v > 1_000_000_000) throw new AdminError(`${what} must be more than $0 and at most $1,000.`);
  return v;
}

/** A plan's internal code, from its English name ("Pro+" → pro_plus): it's in subscribers' tokens, so it never changes. */
export function codeFor(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/\+/g, " plus ")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (/^[a-z]/.test(s) ? s : `plan_${s}`).slice(0, 32).replace(/_+$/, "");
}

/** the words for one language from the form: a name, a line, features one per line */
function copyFrom(input: Input, lang: string): TierCopy | null {
  const name = input.get(`${lang}_name`).trim().slice(0, 40);
  const tagline = input.get(`${lang}_tagline`).trim().slice(0, 200);
  const benefits = input
    .get(`${lang}_benefits`)
    .split("\n")
    .map((b) => b.trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, 12);
  return name ? { name, tagline, benefits } : null;
}

/** what keeps a plan off sale, in the owner's words (none: it can be sold) */
function missing(cat: Catalog, t: Tier, copy = t.copy): string[] {
  const out: string[] = [];
  if (!sellingProduct(cat, t.id, "month") && !sellingProduct(cat, t.id, "year")) out.push("a price (monthly or yearly)");
  // Pro has the app's own words when it has none here
  if (t.id !== "pro") for (const lang of CATALOG_LANGS) if (!copy[lang]) out.push(`its name in ${lang === "en" ? "English" : "Spanish"}`);
  return out;
}

function log(c: Ctx, action: PlanAction, subject: string, reason: string, detail: Record<string, unknown>): D1PreparedStatement {
  return c.env.DB.prepare("INSERT INTO admin_actions (at, action, account_id, subject, reason, detail) VALUES (?, ?, NULL, ?, ?, ?) RETURNING id").bind(c.now, action, subject, reason, JSON.stringify(detail));
}

/** a plan written whole (the built-in Pro gets its row the first time it's changed) */
function writeTier(c: Ctx, t: Omit<Tier, "updatedAt">): D1PreparedStatement {
  return c.env.DB.prepare(
    `INSERT INTO plan_tiers (id, rank, offered, guard_micros, prompt_micros, copy, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT(id) DO UPDATE SET rank = excluded.rank, offered = excluded.offered, guard_micros = excluded.guard_micros, prompt_micros = excluded.prompt_micros, copy = excluded.copy, updated_at = excluded.updated_at`,
  ).bind(t.id, t.rank, t.offered ? 1 : 0, t.guardMicros, t.promptMicros, JSON.stringify(t.copy), c.now);
}

const strip = (t: Tier) => ({ id: t.id, rank: t.rank, offered: t.offered, guardMicros: t.guardMicros, promptMicros: t.promptMicros, copy: t.copy });

/** The plan actions; the log row's id, to show what was done. */
export async function runPlanAction(c: Ctx, name: PlanAction, input: Input, reason: string): Promise<number> {
  const db = c.env.DB;
  const cat = await catalogOf(c);
  const plan = (): Tier => {
    const t = cat.tiers.find((x) => x.id === input.get("tier"));
    if (!t) throw new AdminError("That plan doesn't exist any more. Reload the page.");
    return t;
  };
  /** a plan changed: written whole, and logged as it was and as it is */
  const change = (before: Tier, after: Omit<Tier, "updatedAt">, extra: Record<string, unknown> = {}) => [writeTier(c, after), log(c, name, before.id, reason, { before: strip(before), after, ...extra })];
  let statements: D1PreparedStatement[];
  switch (name) {
    case "plan_add": {
      const en = input.get("en_name").trim().slice(0, 40);
      const es = input.get("es_name").trim().slice(0, 40) || en;
      if (!en) throw new AdminError("Give the plan a name.");
      const id = codeFor(en);
      if (!id || cat.tiers.some((t) => t.id === id)) throw new AdminError(`There's already a plan called “${en}”. Pick another name.`);
      const guard = micros(input.get("guard") || "50", "The AI allowance");
      // a new plan goes above the others (the biggest), and starts off sale
      const after = { id, rank: Math.max(0, ...cat.tiers.map((t) => t.rank)) + 10, offered: false, guardMicros: guard, promptMicros: null, copy: { en: { name: en, tagline: "", benefits: [] }, es: { name: es, tagline: "", benefits: [] } } };
      statements = [writeTier(c, after), log(c, name, id, reason, { before: null, after })];
      break;
    }
    case "plan_ai": {
      const t = plan();
      const guard = micros(input.get("guard"), "The AI allowance");
      const prompt = input.get("prompt").trim() ? micros(input.get("prompt"), "The upgrade nudge") : null;
      if (prompt !== null && prompt >= guard) throw new AdminError("Ask them to upgrade before they reach the allowance: the nudge has to be a smaller amount.");
      statements = change(t, { ...strip(t), guardMicros: guard, promptMicros: prompt });
      break;
    }
    case "plan_words": {
      const t = plan();
      const copy: Record<string, TierCopy> = {};
      for (const lang of CATALOG_LANGS) {
        const words = copyFrom(input, lang);
        if (words) copy[lang] = words;
      }
      // a plan on sale keeps its name in both languages (Pro can go back to the app's own words)
      if (t.offered && t.id !== "pro" && CATALOG_LANGS.some((l) => !copy[l])) throw new AdminError("This plan is on sale: it needs its name in English and in Spanish.");
      statements = change(t, { ...strip(t), copy });
      break;
    }
    case "plan_sale": {
      const t = plan();
      const sell = input.get("sell") === "1";
      if (sell) {
        const gaps = missing(cat, t);
        if (gaps.length) throw new AdminError(`Before it can go on sale, add ${gaps.join(" and ")}.`);
      }
      statements = change(t, { ...strip(t), offered: sell });
      break;
    }
    case "plan_move": {
      const t = plan();
      const order = [...cat.tiers].sort((a, b) => a.rank - b.rank);
      const at = order.findIndex((x) => x.id === t.id);
      const to = input.get("dir") === "up" ? at - 1 : at + 1;
      const other = order[to];
      if (!other) throw new AdminError("It's already at that end of the list.");
      // the two swap places; ranks spaced again so a tie never decides
      const next = [...order];
      [next[at], next[to]] = [other, t];
      statements = [
        ...next.flatMap((x, i) => (x.rank === (i + 1) * 10 ? [] : [writeTier(c, { ...strip(x), rank: (i + 1) * 10 })])),
        log(c, name, t.id, reason, { before: order.map((x) => x.id), after: next.map((x) => x.id) }),
      ];
      break;
    }
    case "product_add": {
      const t = plan();
      const interval = input.get("interval");
      const productId = input.get("product").trim();
      if (interval !== "month" && interval !== "year") throw new AdminError("Pick monthly or yearly.");
      if (!PRODUCT_ID.test(productId)) throw new AdminError("That isn't a Creem product ID. It starts with prod_ (copy it from the product's page in Creem).");
      if (cat.products.some((p) => p.productId === productId)) throw new AdminError("That Creem product is already used here.");
      let product;
      try {
        product = await c.creem.getProduct(productId);
      } catch (error) {
        if (!(error instanceof CreemError)) throw error;
        throw new AdminError(error.status === 404 ? `Creem has no product with that ID in ${liveBilling(c.env) ? "live" : "test"} mode.` : "Creem couldn't be reached. Try again.");
      }
      const period = interval === "month" ? "every-month" : "every-year";
      if (product.id !== productId || !creemModeOk(c.env, product.mode)) throw new AdminError(`That product isn't in Creem's ${liveBilling(c.env) ? "live" : "test"} mode.`);
      if (product.status !== "active") throw new AdminError("That product isn't active in Creem.");
      if (product.billing_type !== "recurring" || product.billing_period !== period) throw new AdminError(`That product isn't billed ${interval === "month" ? "monthly" : "yearly"} in Creem. Pick the other option, or make a ${interval === "month" ? "monthly" : "yearly"} product.`);
      if (product.price <= 0) throw new AdminError("That product has no price in Creem.");
      const replaced = sellingProduct(cat, t.id, interval);
      statements = [
        // the price on sale for this plan and interval stops (kept: whoever pays it keeps paying it); a product from the
        // environment (Pro's defaults) gets a row so it stays known
        ...(replaced ? [stopSelling(c, replaced)] : []),
        db.prepare("INSERT INTO plan_products (product_id, tier_id, interval, cents, currency, added_at, retired_at) VALUES (?, ?, ?, ?, ?, ?, NULL)").bind(productId, t.id, interval, product.price, product.currency.toUpperCase(), c.now),
        log(c, name, t.id, reason, { product: productId, interval, cents: product.price, currency: product.currency.toUpperCase(), replaced: replaced?.productId ?? null }),
      ];
      break;
    }
    case "product_retire": {
      const productId = input.get("product");
      const p = cat.products.find((q) => q.productId === productId);
      if (!p || p.retiredAt !== null) throw new AdminError("That price isn't on sale.");
      statements = [stopSelling(c, p), log(c, name, p.tierId, reason, { product: productId, interval: p.interval })];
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

function stopSelling(c: Ctx, p: Product): D1PreparedStatement {
  return c.env.DB.prepare("INSERT INTO plan_products (product_id, tier_id, interval, cents, currency, added_at, retired_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6) ON CONFLICT(product_id) DO UPDATE SET retired_at = ?6").bind(
    p.productId,
    p.tierId,
    p.interval,
    p.cents,
    p.currency,
    c.now,
  );
}

// ---- the page

const field = (label: string, input: Html, hint?: string) => html`<label>${label}${input}${hint ? html`<span class="hint">${hint}</span>` : ""}</label>`;
const amount = (m: number | null) => (m === null ? "" : String(m / 1_000_000));
/** a price as a customer reads it: $15, $12.50, EUR 15 */
const money = (cents: number, currency: string) => {
  const n = cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100);
  return currency === "USD" ? `$${n}` : `${currency} ${n}`;
};
const whole = (m: number) => (m % 1_000_000 ? dollars(m) : `$${m / 1_000_000}`);
const nameOf = (t: Tier) => t.copy.en?.name ?? (t.id === "pro" ? "Pro" : t.id);
/** every form posts here, with the plan, and comes back to this page */
const form = (action: PlanAction, t: Tier | null, body: Html, o: { inline?: boolean } = {}) =>
  html`<form method="post" action="/admin/action" class="${o.inline ? "inline" : ""}"><input type="hidden" name="action" value="${action}"><input type="hidden" name="back" value="plans">${t ? html`<input type="hidden" name="tier" value="${t.id}">` : ""}${body}</form>`;
const note = html`<label>Note for the log (optional)<input name="reason" maxlength="500" placeholder="e.g. trying a lower allowance"></label>`;

function priceLine(cat: Catalog, t: Tier): Html {
  const month = sellingProduct(cat, t.id, "month");
  const year = sellingProduct(cat, t.id, "year");
  if (!month && !year) return html`<span class="warn">No price yet</span>`;
  const parts = [month ? `${money(month.cents, month.currency)} a month` : null, year ? `${money(year.cents, year.currency)} a year` : null].filter(Boolean);
  return html`${parts.join(" or ")}`;
}

function wordsLine(t: Tier): Html {
  const en = t.copy.en;
  if (!en && t.id === "pro") return html`The app's own words: “Pro” and its six features`;
  if (!en) return html`<span class="warn">Nothing written yet</span>`;
  return html`“${en.name}”${en.tagline ? html` · ${en.tagline}` : ""}${en.benefits.length ? html` · ${en.benefits.length} feature${en.benefits.length === 1 ? "" : "s"}` : ""}${t.copy.es ? "" : html` · <span class="warn">no Spanish yet</span>`}`;
}

function priceForm(cat: Catalog, t: Tier): Html {
  const history = cat.products.filter((p) => p.tierId === t.id);
  const old = history.filter((p) => p.retiredAt !== null);
  const selling = history.filter((p) => p.retiredAt === null);
  return html`<details class="action"><summary>Change the price</summary>
    ${selling.length ? html`<p class="hint">On sale now</p>` : ""}
    ${selling.map((p) =>
      form(
        "product_retire",
        null,
        html`<input type="hidden" name="product" value="${p.productId}"><input type="hidden" name="reason" value=""><span>${money(p.cents, p.currency)} ${p.interval === "month" ? "a month" : "a year"} <span class="mono hint">${p.productId}</span></span><button type="submit" class="danger small">Stop selling this price</button>`,
        { inline: true },
      ),
    )}
    <div class="steps">
      <p>To set a new price:</p>
      <ol>
        <li>In Creem, in this data's mode (live for production's, test for the rest), create a product with the new price, billed monthly or yearly.</li>
        <li>Copy its product ID (it starts with <span class="mono">prod_</span>) and paste it below. It replaces the current price for that billing period.</li>
      </ol>
      <p class="hint">New customers pay the new price. People already paying keep the price they bought.</p>
    </div>
    ${form(
      "product_add",
      t,
      html`${field("Creem product ID", html`<input name="product" required pattern="prod_[A-Za-z0-9_]{4,64}" placeholder="prod_…">`)}
        <label>Billed<select name="interval"><option value="month">Monthly</option><option value="year">Yearly</option></select></label>
        ${note}
        <button type="submit" class="primary">Use this price</button>`,
    )}
    ${old.length ? html`<p class="hint">Older prices, still paid by whoever bought them: ${old.map((p) => `${money(p.cents, p.currency)} ${p.interval === "month" ? "a month" : "a year"}`).join(", ")}</p>` : ""}
  </details>`;
}

function aiForm(t: Tier): Html {
  return html`<details class="action"><summary>Change the AI allowance or the upgrade nudge</summary>
    ${form(
      "plan_ai",
      t,
      html`${field("Most AI one subscriber can use in a month ($)", html`<input name="guard" required inputmode="decimal" value="${amount(t.guardMicros)}">`, "What Terno pays the AI providers for them, at most. When they reach it, their AI pauses until next month.")}
        ${field("Ask them to upgrade after ($)", html`<input name="prompt" inputmode="decimal" value="${amount(t.promptMicros)}" placeholder="Never">`, "Leave empty to never ask. Only shown when a bigger plan is on sale. Must be less than the amount above.")}
        ${note}
        <button type="submit" class="primary">Save</button>`,
    )}
  </details>`;
}

function wordsForm(t: Tier): Html {
  return html`<details class="action"><summary>Change what customers read</summary>
    ${t.id === "pro" ? html`<p class="hint">Leave both empty to keep the app's own words for Pro (its name and six features, in every language).</p>` : ""}
    ${form(
      "plan_words",
      t,
      html`${CATALOG_LANGS.map(
        (lang) => html`<fieldset><legend>${lang === "en" ? "English" : "Spanish"}</legend>
            ${field("Name", html`<input name="${lang}_name" maxlength="40" value="${t.copy[lang]?.name ?? ""}" placeholder="${lang === "en" ? "Pro+" : "Pro+"}">`, lang === "en" ? "On the button: “Get Pro+ · $30 a month”." : undefined)}
            ${field("One line about it", html`<input name="${lang}_tagline" maxlength="200" value="${t.copy[lang]?.tagline ?? ""}" placeholder="${lang === "en" ? "Pro, with room for heavy use" : "Pro, con margen para uso intensivo"}">`)}
            ${field("Features, one per line", html`<textarea name="${lang}_benefits" rows="4" placeholder="${lang === "en" ? "Everything in Pro\nThree times the Terno AI each month" : "Todo lo de Pro\nEl triple de Terno AI cada mes"}">${(t.copy[lang]?.benefits ?? []).join("\n")}</textarea>`)}
          </fieldset>`,
      )}
        ${note}
        <button type="submit" class="primary">Save</button>`,
    )}
  </details>`;
}

function saleControl(cat: Catalog, t: Tier): Html {
  if (t.offered)
    return html`<details class="action quiet"><summary>Stop selling</summary>${form(
      "plan_sale",
      t,
      html`<input type="hidden" name="sell" value="0"><p class="hint">New customers won't see or buy ${nameOf(t)}. People already paying keep it, with its allowance.</p>${note}<button type="submit" class="danger">Stop selling ${nameOf(t)}</button>`,
    )}</details>`;
  const gaps = missing(cat, t);
  return gaps.length
    ? html`<span class="hint">To put it on sale, add ${gaps.join(" and ")}.</span>`
    : form("plan_sale", t, html`<input type="hidden" name="sell" value="1"><input type="hidden" name="reason" value=""><button type="submit" class="primary">Start selling</button>`, { inline: true });
}

function planCard(cat: Catalog, t: Tier, i: number, count: number): Html {
  const moves = count > 1 ? html`<div class="moves">${i > 0 ? form("plan_move", t, html`<input type="hidden" name="dir" value="up"><input type="hidden" name="reason" value=""><button type="submit" class="small" title="Smaller: shown earlier">↑ Move up</button>`, { inline: true }) : ""}${i < count - 1 ? form("plan_move", t, html`<input type="hidden" name="dir" value="down"><input type="hidden" name="reason" value=""><button type="submit" class="small" title="Bigger: shown later">↓ Move down</button>`, { inline: true }) : ""}</div>` : "";
  return html`<section class="plan">
    <div class="plan-head">
      <h2>${nameOf(t)} ${t.offered ? html`<span class="pill good">On sale</span>` : html`<span class="pill">Not on sale</span>`}</h2>
      ${moves}
    </div>
    <dl class="facts">
      <dt>Price</dt><dd>${priceLine(cat, t)}</dd>
      <dt>AI allowance</dt><dd>Up to ${whole(t.guardMicros)} of AI per subscriber each month</dd>
      <dt>Upgrade nudge</dt><dd>${t.promptMicros === null ? html`<span class="hint">Never</span>` : html`After ${whole(t.promptMicros)} of AI in a month, they're asked to move to a bigger plan`}</dd>
      <dt>Customers read</dt><dd>${wordsLine(t)}</dd>
    </dl>
    <div class="sale">${saleControl(cat, t)}</div>
    <div class="actions">${priceForm(cat, t)}${aiForm(t)}${wordsForm(t)}</div>
  </section>`;
}

export function plansPage(cat: Catalog, notice: Html | null): PageContent {
  const order = [...cat.tiers].sort((a, b) => a.rank - b.rank);
  return {
    title: "Plans",
    body: html`<h1>Plans</h1>
      <div class="how">
        <ul>
          <li>The app shows every plan that's <strong>on sale</strong>, smallest first, as in this list.</li>
          <li>A subscriber can upgrade to any plan below theirs. Creem charges the difference for the rest of their month (or year) right away.</li>
          <li>Prices come from Creem. Changes reach the app within an hour, with no app update.</li>
        </ul>
      </div>
      ${notice ?? ""}
      ${order.map((t, i) => planCard(cat, t, i, order.length))}
      <section class="plan new">
        <details class="action"><summary>Add a plan</summary>
          ${form(
            "plan_add",
            null,
            html`${field("Name in English", html`<input name="en_name" required maxlength="40" placeholder="Pro+">`)}
              ${field("Name in Spanish", html`<input name="es_name" maxlength="40" placeholder="Same as English if empty">`)}
              ${field("Most AI one subscriber can use in a month ($)", html`<input name="guard" inputmode="decimal" value="50">`)}
              <p class="hint">It starts off sale, at the bottom of the list. Then give it a price, write what customers read, and press Start selling.</p>
              ${note}
              <button type="submit" class="primary">Add plan</button>`,
          )}
        </details>
      </section>`,
  };
}

export const plansHref = (done?: number) => href("/admin/plans", { done });

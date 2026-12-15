// plan 97: what `pnpm deploy:site` runs, in order (Codex review 1: the database exists and is migrated before a
// Worker that needs it goes live; any failing step stops everything after it). Pure, so a test checks the order.
import { cents, PRO_PRICE } from "./pro-price.mjs";

/** Plan 462: production's catalog, which the site's price must agree with before it goes live */
export const PLANS_URL = "https://cloud.terno.app/v1/plans?lang=en";

/**
 * Plan 462: why the site's Pro price isn't what checkout charges (null: it is). `plans` is the catalog's answer
 * (`GET /v1/plans`): Pro must be sold monthly and yearly at the site's two prices, in its currency.
 * @param {unknown} plans
 * @param {{ month: number; year: number; currency: string }} [price]
 * @returns {string | null}
 */
export function priceProblem(plans, price = PRO_PRICE) {
  const pro = Array.isArray(plans?.tiers) ? plans.tiers.find((t) => t?.id === "pro") : undefined;
  if (!pro) return "production's catalog doesn't sell Pro";
  for (const interval of /** @type {const} */ (["month", "year"])) {
    const sold = pro[interval];
    const want = `${cents(price[interval])} cents ${price.currency}`;
    if (!sold) return `production's catalog sells no ${interval === "month" ? "monthly" : "yearly"} Pro; the site says ${want}`;
    if (sold.cents !== cents(price[interval]) || sold.currency !== price.currency) return `production's catalog sells ${interval === "month" ? "monthly" : "yearly"} Pro at ${sold.cents} cents ${sold.currency}; the site says ${want}`;
  }
  return null;
}

/**
 * Plan 462: reads the catalog at `url` and says whether it sells Pro at the site's price. `unread`: it couldn't be read
 * (a network error, a status, not JSON), which says nothing about the price (Codex review: an outage never reads as one).
 * @param {string} url
 * @param {typeof fetch} [get]
 * @returns {Promise<{ ok: boolean; unread?: boolean; problem?: string }>}
 */
export async function pricesAt(url, get = fetch, price = PRO_PRICE) {
  const read = await get(url, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(15_000) })
    .then(async (res) => (res.status === 200 ? { plans: await res.json() } : { error: `it answered ${res.status}` }))
    .catch((error) => ({ error: error?.message ?? String(error) }));
  if ("error" in read) return { ok: false, unread: true, problem: `couldn't read it: ${read.error}` };
  const problem = priceProblem(read.plans, price);
  return problem ? { ok: false, problem } : { ok: true };
}

const UNREAD = "production's catalog couldn't be read, so the price isn't confirmed: deploy again once cloud.terno.app answers";

/** @param {{ preview: boolean }} o */
export function deploySteps({ preview }) {
  const env = preview ? ["--env", "preview"] : ["--env", ""];
  const database = preview ? "terno-site-waitlist-preview" : "terno-site-waitlist";
  return [
    { name: "signed in", cmd: "pnpm", args: ["exec", "wrangler", "whoami"], hint: "run `pnpm --filter @terno/site exec wrangler login`" },
    // plan 462: terno.app never says a price checkout doesn't charge (a preview is noindex, and goes on regardless)
    ...(preview ? [] : [{ name: "prices", checkPrices: PLANS_URL, hint: "terno.app's Pro price (src/pro-price.mjs) isn't what production sells: put the new price on sale in the admin's Plans page first, or fix the site's", unreadHint: UNREAD }]),
    { name: "tests", cmd: "pnpm", args: ["exec", "vitest", "run", "--project", "unit", "apps/site"], cwd: "repo", hint: "the site's tests failed" },
    { name: "build", cmd: "pnpm", args: ["build"], hint: "the build failed" },
    { name: "database", ensureDatabase: database, hint: `couldn't find or create the D1 database ${database}` },
    { name: "migrations", cmd: "pnpm", args: ["exec", "wrangler", "d1", "migrations", "apply", "DB", "--remote", ...env], hint: "the database's migrations didn't apply" },
    // asked again just before going live, in case the price changed during the build
    ...(preview ? [] : [{ name: "prices again", checkPrices: PLANS_URL, hint: "production's Pro price changed during the deploy: nothing went live; deploy again", unreadHint: `${UNREAD}; nothing went live` }]),
    { name: "deploy", cmd: "pnpm", args: ["exec", "wrangler", "deploy", ...env], capture: true, hint: "wrangler deploy failed (the live site is unchanged)" },
  ];
}

/**
 * Runs the steps in order and stops at the first failure. `exec(step)` runs one command and returns
 * `{ ok, stdout }`; `ensureDatabase(name)` returns whether the database exists or was created; `checkPrices(url)`
 * whether the catalog there sells Pro at the site's price (`pricesAt`), and whether it couldn't be read.
 * @returns {Promise<{ ok: boolean; failed?: string; hint?: string; stdout: string }>}
 */
export async function runSteps(steps, { exec, ensureDatabase, checkPrices }) {
  let stdout = "";
  for (const step of steps) {
    if (step.checkPrices) {
      const prices = await checkPrices(step.checkPrices);
      if (!prices.ok) return { ok: false, failed: step.name, hint: prices.unread ? step.unreadHint : step.hint, stdout };
      continue;
    }
    const ok = step.ensureDatabase ? await ensureDatabase(step.ensureDatabase) : await exec(step).then((r) => ((stdout = r.stdout ?? stdout), r.ok));
    if (!ok) return { ok: false, failed: step.name, hint: step.hint, stdout };
  }
  return { ok: true, stdout };
}

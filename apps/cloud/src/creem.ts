import { z } from "zod";
import type { Env } from "./env";

/**
 * Creem's documented API (test mode while this runs locally, plan 298 §1), read 2026-11-28: create and retrieve a
 * checkout, retrieve a subscription, and a customer's billing portal link. Nested objects come as an id or the object.
 */

/** Creem refused, answered something unreadable, or couldn't be reached. */
export class CreemError extends Error {
  constructor(readonly status: number) {
    super(`Creem: ${status}`);
    this.name = "CreemError";
  }
}

const ref = z.union([z.string(), z.object({ id: z.string() }).loose()]).transform((v) => (typeof v === "string" ? v : v.id));
/** an ISO date as ms; anything else fails the parse (Creem answered something unreadable) */
const iso = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)))
  .transform((s) => Date.parse(s));
const metadata = z.record(z.string(), z.unknown()).nullish();

/** The checkout's order (OrderEntity): `paid` once paid, its `created_at` an ISO date. */
const order = z.object({ status: z.string(), created_at: iso }).loose();

export const creemCheckout = z
  .object({
    id: z.string(),
    mode: z.string(),
    status: z.string(),
    product: ref,
    request_id: z.string().nullish(),
    metadata,
    checkout_url: z.string().nullish(),
    subscription: ref.nullish(),
    customer: ref.nullish(),
    order: order.nullish(),
  })
  .loose();
export type CreemCheckout = z.infer<typeof creemCheckout>;

export const creemSubscription = z
  .object({
    id: z.string(),
    mode: z.string(),
    status: z.string(),
    product: ref,
    customer: ref,
    current_period_start_date: iso.nullish(),
    current_period_end_date: iso.nullish(),
    updated_at: iso,
    metadata,
    /** the last paid transaction (TransactionEntity); its status says whether it was refunded or charged back since */
    last_transaction: z.object({ status: z.string() }).loose().nullish(),
  })
  .loose();
export type CreemSubscription = z.infer<typeof creemSubscription>;

const portal = z.object({ customer_portal_link: z.string() }).loose();

/** Plan 308: a product as Creem has it (ProductEntity), checked before the admin sells it. */
export const creemProduct = z
  .object({
    id: z.string(),
    mode: z.string(),
    status: z.string(),
    price: z.number().int(),
    currency: z.string(),
    billing_type: z.string(),
    billing_period: z.string(),
  })
  .loose();
export type CreemProduct = z.infer<typeof creemProduct>;

export interface Creem {
  createCheckout(input: { productId: string; requestId: string; claimId: string; successUrl: string }): Promise<CreemCheckout>;
  getCheckout(id: string): Promise<CreemCheckout>;
  getSubscription(id: string): Promise<CreemSubscription>;
  portalLink(customerId: string): Promise<string>;
  /** plan 308 */
  getProduct(id: string): Promise<CreemProduct>;
  /**
   * Plan 308: moves a subscription to another product, the prorated difference charged now (Creem's
   * `proration-charge-immediately`, read 2026-11-28: api-reference/endpoint/upgrade-subscription).
   */
  upgradeSubscription(id: string, productId: string): Promise<CreemSubscription>;
}

/** Creem's own pages are HTTPS on creem.io: anything else isn't handed to the app to open. */
export function isCreemPage(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && (url.hostname === "creem.io" || url.hostname.endsWith(".creem.io"));
  } catch {
    return false;
  }
}

/**
 * Creem's TransactionStatus values that take the money back (refunded, chargedBack; the webhook guide's dispute sample
 * spells it "chargeback"). A partial refund doesn't end Pro.
 */
const REVOKING = new Map([
  ["refunded", "refund"],
  ["chargedBack", "dispute"],
  ["chargeback", "dispute"],
]);
export function revocationOf(sub: CreemSubscription): string | null {
  return REVOKING.get(sub.last_transaction?.status ?? "") ?? null;
}

/** Test mode only while this runs locally: a production object never counts. */
export const isTestMode = (mode: string) => mode === "test" || mode === "sandbox";

export function creemClient(env: Env): Creem {
  async function call<T>(path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${env.CREEM_BASE_URL}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "x-api-key": env.CREEM_API_KEY, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        // the key goes to Creem's API host and nowhere else
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new CreemError(0);
    }
    if (!res.ok) throw new CreemError(res.status);
    const parsed = schema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new CreemError(res.status);
    return parsed.data;
  }
  return {
    createCheckout: ({ productId, requestId, claimId, successUrl }) =>
      call("/v1/checkouts", creemCheckout, { product_id: productId, request_id: requestId, metadata: { claimId }, success_url: successUrl }),
    getCheckout: (id) => call(`/v1/checkouts?checkout_id=${encodeURIComponent(id)}`, creemCheckout),
    getSubscription: (id) => call(`/v1/subscriptions?subscription_id=${encodeURIComponent(id)}`, creemSubscription),
    portalLink: async (customerId) => (await call("/v1/customers/billing", portal, { customer_id: customerId })).customer_portal_link,
    getProduct: (id) => call(`/v1/products?product_id=${encodeURIComponent(id)}`, creemProduct),
    upgradeSubscription: (id, productId) => call(`/v1/subscriptions/${encodeURIComponent(id)}/upgrade`, creemSubscription, { product_id: productId, update_behavior: "proration-charge-immediately" }),
  };
}

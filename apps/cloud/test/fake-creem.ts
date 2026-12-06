/**
 * Creem's test-mode API as plan 298 uses it (create and retrieve checkouts, retrieve subscriptions, the billing
 * portal), in memory, answering at the Worker's fetch boundary. Tests drive payment and later state changes.
 */
const DAY = 86_400_000;

export interface FakeCheckout {
  id: string;
  object: "checkout";
  mode: string;
  status: "pending" | "processing" | "completed" | "expired";
  product: string;
  request_id?: string;
  metadata?: Record<string, unknown>;
  checkout_url: string;
  success_url?: string;
  subscription?: string | { id: string };
  customer?: string | { id: string; email: string };
  order?: { id: string; object: "order"; status: "pending" | "paid"; created_at: string; updated_at: string };
}

export interface FakeSubscription {
  id: string;
  object: "subscription";
  mode: string;
  status: string;
  product: string | { id: string };
  customer: string | { id: string };
  current_period_start_date?: string;
  current_period_end_date?: string;
  updated_at: string;
  metadata?: Record<string, unknown>;
  last_transaction?: { id: string; object: "transaction"; status: string; created_at: number };
}

export class FakeCreem {
  readonly checkouts = new Map<string, FakeCheckout>();
  /**
   * Plan 308: products as Creem holds them (Pro's two are there from the start); a test adds a tier's with `product()`.
   * A product's period length is its billing period's.
   */
  readonly products = new Map<string, { id: string; mode: string; status: string; price: number; currency: string; billing_type: string; billing_period: string }>();
  /** plan 308: the upgrade calls, in order; `upgradeFails`: the next one answers 503 (after changing the product or not) */
  readonly upgrades: { id: string; product_id: string; update_behavior: string }[] = [];
  upgradeFails: "before" | "after" | "refused" | null = null;
  readonly subscriptions = new Map<string, FakeSubscription>();
  /** every call, as method and path (never bodies or keys) */
  readonly calls: string[] = [];
  /** the next calls answer 503 */
  failing = 0;
  /** runs before each call is answered (a test's chance to change the world mid-request) */
  beforeAnswer: ((path: string) => Promise<void> | void) | null = null;
  private seq = 0;

  constructor(
    readonly apiKey: string,
    readonly productId: string,
    /** plan 307: Terno Pro (yearly), its subscriptions a year long */
    readonly yearlyProductId: string | null = null,
    /** plan 340: the mode everything here is in ("prod" is Creem's live mode) */
    readonly mode: string = "test",
  ) {
    this.product(productId, 1500, "every-month", { mode });
    if (yearlyProductId) this.product(yearlyProductId, 14_400, "every-year", { mode });
  }

  /** plan 308: a product in Creem's test mode */
  product(id: string, price: number, period: "every-month" | "every-year", o: { mode?: string; status?: string; currency?: string } = {}): void {
    this.products.set(id, { id, mode: o.mode ?? "test", status: o.status ?? "active", price, currency: o.currency ?? "USD", billing_type: "recurring", billing_period: period });
  }

  /**
   * The buyer paid on Creem's page (at `now`): the checkout completes with a paid order and a new subscription, active
   * for a month (a year for the yearly product, plan 307). `customer` reuses a Creem customer (the same buyer paying again).
   */
  pay(checkoutId: string, o: { now?: number; status?: string; customer?: string; subscription?: Partial<FakeSubscription> } = {}): FakeSubscription {
    const checkout = this.checkouts.get(checkoutId);
    if (!checkout) throw new Error(`no checkout ${checkoutId}`);
    const now = o.now ?? Date.now();
    const id = `sub_${++this.seq}`;
    const customer = o.customer ?? `cust_${this.seq}`;
    const sub: FakeSubscription = {
      id,
      object: "subscription",
      mode: this.mode,
      status: o.status ?? "active",
      product: { id: checkout.product },
      customer,
      current_period_start_date: new Date(now).toISOString(),
      current_period_end_date: new Date(now + (this.products.get(checkout.product)?.billing_period === "every-year" ? 365 : 30) * DAY).toISOString(),
      updated_at: new Date(now).toISOString(),
      metadata: checkout.metadata,
      last_transaction: { id: `tran_${this.seq}`, object: "transaction", status: "paid", created_at: now },
      ...o.subscription,
    };
    this.subscriptions.set(id, sub);
    const at = new Date(now).toISOString();
    Object.assign(checkout, {
      status: "completed",
      subscription: { id, object: "subscription" },
      customer: { id: customer, email: "buyer@example.com" },
      order: { id: `ord_${this.seq}`, object: "order", status: "paid", created_at: at, updated_at: at },
    });
    return sub;
  }

  /** Creem's state moves on (a renewal, a cancellation): `updated_at` moves with it unless given. */
  update(subId: string, patch: Partial<FakeSubscription>): FakeSubscription {
    const sub = this.subscriptions.get(subId);
    if (!sub) throw new Error(`no subscription ${subId}`);
    Object.assign(sub, { updated_at: new Date(Date.parse(sub.updated_at) + 1000).toISOString() }, patch);
    return sub;
  }

  async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    this.calls.push(`${req.method} ${url.pathname}`);
    if (req.headers.get("x-api-key") !== this.apiKey) return Response.json({ message: "Unauthorized" }, { status: 401 });
    await this.beforeAnswer?.(url.pathname);
    if (this.failing > 0) {
      this.failing--;
      return new Response("unavailable", { status: 503 });
    }
    if (req.method === "POST" && url.pathname === "/v1/checkouts") {
      const body = (await req.json()) as { product_id: string; request_id?: string; metadata?: Record<string, unknown>; success_url?: string };
      if (!this.products.has(body.product_id)) return Response.json({ message: "Product not found" }, { status: 404 });
      const id = `ch_${++this.seq}`;
      const checkout: FakeCheckout = { id, object: "checkout", mode: this.mode, status: "pending", product: body.product_id, request_id: body.request_id, metadata: body.metadata, success_url: body.success_url, checkout_url: `https://creem.io/test/checkout/${body.product_id}/${id}` };
      this.checkouts.set(id, checkout);
      return Response.json(checkout);
    }
    if (req.method === "GET" && url.pathname === "/v1/checkouts") {
      const checkout = this.checkouts.get(url.searchParams.get("checkout_id") ?? "");
      return checkout ? Response.json(checkout) : Response.json({ message: "Not found" }, { status: 404 });
    }
    if (req.method === "GET" && url.pathname === "/v1/subscriptions") {
      const sub = this.subscriptions.get(url.searchParams.get("subscription_id") ?? "");
      return sub ? Response.json(sub) : Response.json({ message: "Not found" }, { status: 404 });
    }
    if (req.method === "GET" && url.pathname === "/v1/products") {
      const product = this.products.get(url.searchParams.get("product_id") ?? "");
      return product ? Response.json(product) : Response.json({ message: "Not found" }, { status: 404 });
    }
    const upgrade = /^\/v1\/subscriptions\/([^/]+)\/upgrade$/.exec(url.pathname);
    if (req.method === "POST" && upgrade) {
      const body = (await req.json()) as { product_id: string; update_behavior: string };
      const sub = this.subscriptions.get(decodeURIComponent(upgrade[1]!));
      if (!sub) return Response.json({ message: "Not found" }, { status: 404 });
      if (!this.products.has(body.product_id)) return Response.json({ message: "Product not found" }, { status: 404 });
      this.upgrades.push({ id: sub.id, ...body });
      const fails = this.upgradeFails;
      this.upgradeFails = null;
      if (fails === "before") return new Response("unavailable", { status: 503 });
      // Creem's own refusal (a discount on the subscription, say): nothing changed or charged
      if (fails === "refused") return Response.json({ message: "Subscription cannot be upgraded" }, { status: 422 });
      // the product moves, the period stays (Creem's proration-charge-immediately)
      Object.assign(sub, { product: { id: body.product_id }, updated_at: new Date(Date.parse(String(sub.updated_at)) + 1000).toISOString() });
      // a charge taken, the answer lost
      if (fails === "after") return new Response("unavailable", { status: 503 });
      return Response.json(sub);
    }
    if (req.method === "POST" && url.pathname === "/v1/customers/billing") {
      const { customer_id } = (await req.json()) as { customer_id: string };
      return Response.json({ customer_portal_link: `https://creem.io/test/portal/${customer_id}` });
    }
    return Response.json({ message: "Not found" }, { status: 404 });
  }
}

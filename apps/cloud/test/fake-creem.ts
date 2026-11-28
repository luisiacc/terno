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
}

export class FakeCreem {
  readonly checkouts = new Map<string, FakeCheckout>();
  readonly subscriptions = new Map<string, FakeSubscription>();
  /** every call, as method and path (never bodies or keys) */
  readonly calls: string[] = [];
  /** the next calls answer 503 */
  failing = 0;
  private seq = 0;

  constructor(
    readonly apiKey: string,
    readonly productId: string,
  ) {}

  /** The buyer paid on Creem's page: the checkout completes with a new subscription, active for a month from `now`. */
  pay(checkoutId: string, o: { now?: number; status?: string; subscription?: Partial<FakeSubscription> } = {}): FakeSubscription {
    const checkout = this.checkouts.get(checkoutId);
    if (!checkout) throw new Error(`no checkout ${checkoutId}`);
    const now = o.now ?? Date.now();
    const id = `sub_${++this.seq}`;
    const customer = `cust_${this.seq}`;
    const sub: FakeSubscription = {
      id,
      object: "subscription",
      mode: "test",
      status: o.status ?? "active",
      product: { id: this.productId },
      customer,
      current_period_start_date: new Date(now).toISOString(),
      current_period_end_date: new Date(now + 30 * DAY).toISOString(),
      updated_at: new Date(now).toISOString(),
      metadata: checkout.metadata,
      ...o.subscription,
    };
    this.subscriptions.set(id, sub);
    Object.assign(checkout, { status: "completed", subscription: { id, object: "subscription" }, customer: { id: customer, email: "buyer@example.com" } });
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
    if (this.failing > 0) {
      this.failing--;
      return new Response("unavailable", { status: 503 });
    }
    if (req.method === "POST" && url.pathname === "/v1/checkouts") {
      const body = (await req.json()) as { product_id: string; request_id?: string; metadata?: Record<string, unknown>; success_url?: string };
      if (body.product_id !== this.productId) return Response.json({ message: "Product not found" }, { status: 404 });
      const id = `ch_${++this.seq}`;
      const checkout: FakeCheckout = { id, object: "checkout", mode: "test", status: "pending", product: body.product_id, request_id: body.request_id, metadata: body.metadata, success_url: body.success_url, checkout_url: `https://creem.io/test/checkout/${body.product_id}/${id}` };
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
    if (req.method === "POST" && url.pathname === "/v1/customers/billing") {
      const { customer_id } = (await req.json()) as { customer_id: string };
      return Response.json({ customer_portal_link: `https://creem.io/test/portal/${customer_id}` });
    }
    return Response.json({ message: "Not found" }, { status: 404 });
  }
}

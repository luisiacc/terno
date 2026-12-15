import { randomBytes, randomInt } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { APPLE_BUNDLE_ID, APPLE_PRO_PRODUCTS, appleIntervalOf, RELAY_ENDPOINTS, RELAY_PATHS, newSigningKey, signEntitlement, type CloudError, type PlansResponse, type RelayUpstream, type TrustedKey } from "@terno/cloud-protocol";
import { PRO_MONTHLY, PRO_YEARLY, type DevAiKeys } from "@terno/core";

/**
 * A stand-in for Terno's server on loopback, with the protocol's routes (`@terno/cloud-protocol`): plan 298's tests
 * (the backend's real client, network policy and fetch are what's tested) and, plan 345, a dev run's Pro server, so a
 * purchase can be simulated with no Creem and no Terno server. Creem is a call: `pay()` is the checkout completed.
 */
/** plan 320 §4.7 item 1: the address the stand-in says its codes come from */
export const STAND_IN_CODE_FROM = "codes@stand-in.terno.invalid";

export interface StandIn {
  url: string;
  keys: TrustedKey[];
  /** every request, in order: its path and how it was authorized (`Install …`, `Session …`, or null) */
  calls: { path: string; auth: string | null; body: Record<string, unknown> }[];
  /** what the checkout URL is (fixed, so a test can match it) */
  checkoutUrl: string;
  /** plan 307: whether the checkout says what it sells (false: a server from before plan 307, monthly whatever's asked) */
  saysInterval: boolean;
  /**
   * Plan 308: Terno's plans as `GET /v1/plans` serves them (by `lang`: Pro has no words of its own, as the default
   * catalog). A checkout or a change on another revision is refused `offer_changed`; a change moves to a higher tier.
   */
  plans: (lang: string) => PlansResponse;
  /** plan 308: whether the checkout says which plan it sells (false: a server from before plan 308, Pro whatever's asked) */
  saysTier: boolean;
  /** plan 308: a server from before plan 308 (or one rolled back): `/v1/plans` is not found */
  noPlans: boolean;
  portalUrl: string;
  /** Creem completed the checkout: the latest claim (or that one) is paid */
  pay(claimId?: string): void;
  /** the server no longer has this purchase (voided, expired): its status is none, and redeeming it is not_found */
  forget(claimId: string): void;
  /** the last code mailed to that address */
  lastCode(email: string): string | null;
  /**
   * plan 320, the one-code design (A): a member's commit admitted the device whose code join this is (the stand-in has
   * no devices of its own): its `/v1/auth/device` signs it in to the address's account, once per token. Returns that id.
   */
  grantDevice(joinId: string, email: string): string;
  /** plan 304: who the code is mailed from (null: kept, not mailed, as the dev outbox) */
  mailFrom: string | null;
  /** an account's subscription ends or changes (status as Creem's, reconciled) */
  subscription(email: string, sub: { status: "active" | "scheduled_cancel" | "past_due"; periodEnd: number; tier?: string; interval?: "month" | "year" } | null): void;
  /** every request answered with a redirect elsewhere (revision 6: never followed) */
  redirectAll: boolean;
  /** sessions the server forgets (expired, revoked) */
  revokeSessions(): void;
  /** the next request to `path` waits until the returned function is called (its answer is worked out after) */
  hold(path: string): () => void;
  /** told of each request as it's answered, before the answer is worked out */
  onRequest: ((path: string) => Promise<void>) | null;
  /** every request refused at the connection (the server unreachable) */
  down: boolean;
  /**
   * Plan 372: an App Store transaction as the phone sends it (`appleJws`'s, never verified here): it pays the purchase
   * whose token it carries, once; one already an account's is `already_linked`; another app's is refused
   */
  appleTransactions: Map<string, { account: string | null; claim: string | null }>;
  close(): Promise<void>;
}

/** Plan 372: a transaction as the stand-in reads it (the real server verifies Apple's signature over this) */
export interface StandInAppleTx {
  originalTransactionId: string;
  appAccountToken?: string;
  expiresDate: number;
  bundleId?: string;
  /** plan 461: the product bought (none: monthly) */
  productId?: string;
}
/** a JWS-shaped transaction the stand-in reads (its signature is no one's) */
export const appleJws = (tx: StandInAppleTx): string => `eyJhbGciOiJFUzI1NiJ9.${Buffer.from(JSON.stringify({ bundleId: APPLE_BUNDLE_ID, productId: APPLE_PRO_PRODUCTS.month, ...tx })).toString("base64url")}.c2ln`;

/** Terno's relay's upstreams, fixed (as the Worker's, relay/index.ts): nothing the client sends chooses where a request goes */
const UPSTREAM: Readonly<Record<RelayUpstream, string>> = {
  anthropic: "https://api.anthropic.com/v1/messages",
  openai: "https://api.openai.com/v1/chat/completions",
  jev: "https://api.typesafe.ai/v1/systemone",
};
const ANTHROPIC_VERSION = "2023-06-01";

export interface StandInOptions {
  now?: () => number;
  checkoutUrl?: string;
  portalUrl?: string;
  /** keep every request in `calls` (tests); a dev run's stand-in keeps none (plan 345: no headers held) */
  record?: boolean;
  /**
   * Plan 345: a relay, so Terno AI works under a simulated Pro: a request with a credential this stand-in issued goes to
   * the provider's fixed address with Dev mode's own key for it, as the Worker sends Terno's. No key: 503.
   */
  relay?: { keys: DevAiKeys; fetch?: typeof fetch };
}

const id = () => randomBytes(12).toString("base64url");
const secret = () => randomBytes(32).toString("base64url");
const DAY = 24 * 60 * 60_000;
type StandInClaim = { secret: string; install: string; state: "pending" | "paid" | "redeemed"; account: string | null; tier: string; interval: "month" | "year"; apple?: string; periodEnd?: number };
/**
 * a paid claim's subscription: the period its App Store transaction ends (plan 461), else one of its length from now;
 * Apple's store for one bought there
 */
const subOf = (claim: StandInClaim, at: number) => ({ status: "active" as const, periodEnd: claim.periodEnd ?? at + (claim.interval === "year" ? 365 : 30) * DAY, tier: claim.tier, interval: claim.interval, ...(claim.apple ? { store: "apple" as const } : {}) });

export async function startStandIn(o: StandInOptions = {}): Promise<StandIn> {
  const record = o.record ?? true;
  const now = o.now ?? Date.now;
  const { privateKey, publicKey } = await newSigningKey();
  const keyId = "fake-1";
  const installs = new Map<string, string>();
  /** plan 320: provider sign-in nonces, by install */
  const nonces = new Map<string, string>();
  const claims = new Map<string, StandInClaim>();
  const codes = new Map<string, string>();
  const sessions = new Map<string, { account: string; email: string }>();
  const accounts = new Map<string, string>();
  /** plan 344: the account each claim's start moved it to */
  const started = new Map<string, string>();
  const subs = new Map<string, { status: "active" | "scheduled_cancel" | "past_due"; periodEnd: number; tier?: string; interval?: "month" | "year"; store?: "apple" }>();
  let lastClaim: string | null = null;
  const holds = new Map<string, Promise<void>>();
  /** plan 345: the AI credentials issued, and when each expires (the relay takes only these) */
  const credentials = new Map<string, number>();

  /** plan 320 (A): the device joins a test granted, and the session token each was exchanged for */
  const grants = new Map<string, { email: string; token: string | null }>();
  const accountOf = (email: string) => {
    let account = accounts.get(email);
    if (!account) accounts.set(email, (account = id()));
    return account;
  };

  const fake: StandIn = {
    url: "",
    keys: [{ keyId, publicKey }],
    calls: [],
    checkoutUrl: o.checkoutUrl ?? "https://checkout.creem.io/test/terno-fake",
    saysInterval: true,
    saysTier: true,
    noPlans: false,
    plans: () => ({ revision: 1, tiers: [{ id: "pro", rank: 10, lang: "", name: "Pro", tagline: "", benefits: [], month: { cents: Math.round(PRO_MONTHLY.amount * 100), currency: PRO_MONTHLY.currency }, year: { cents: Math.round(PRO_YEARLY.amount * 100), currency: PRO_YEARLY.currency } }], known: [{ id: "pro", rank: 10, name: "Pro" }] }),
    portalUrl: o.portalUrl ?? "https://creem.io/my-orders/fake-portal",
    redirectAll: false,
    mailFrom: "signin@terno.app",
    forget(claimId) {
      claims.delete(claimId);
    },
    pay(claimId) {
      const claim = claims.get(claimId ?? lastClaim ?? "");
      if (claim && claim.state === "pending") claim.state = "paid";
    },
    lastCode: (email) => codes.get(email.toLowerCase()) ?? null,
    grantDevice: (joinId, email) => {
      grants.set(joinId, { email: email.toLowerCase(), token: null });
      return accountOf(email.toLowerCase());
    },
    subscription(email, sub) {
      const account = accountOf(email.toLowerCase());
      if (sub) subs.set(account, sub);
      else subs.delete(account);
    },
    revokeSessions: () => sessions.clear(),
    hold(path) {
      let release!: () => void;
      holds.set(path, new Promise<void>((r) => (release = r)));
      return release;
    },
    onRequest: null,
    down: false,
    appleTransactions: new Map(),
    close: () => {
      // plan 345 (Codex code review #3): requests out to a provider end now, so quitting never waits on one
      for (const abort of open) abort.abort();
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };

  /** the account's entitlement, as the Worker signs it, or null without Pro */
  async function mint(account: string): Promise<string | null> {
    const sub = subs.get(account);
    if (!sub) return null;
    return signEntitlement({ v: 1, keyId, accountId: account, plan: "pro", ...(sub.tier ? { tierId: sub.tier } : {}), ...(sub.interval ? { interval: sub.interval } : {}), ...(sub.store ? { store: sub.store } : {}), status: sub.status, periodEnd: sub.periodEnd, graceUntil: sub.periodEnd + 7 * DAY, renews: sub.status === "active", issuedAt: now() }, privateKey);
  }

  async function route(path: string, auth: string | null, body: Record<string, unknown>): Promise<[number, unknown]> {
    const fail = (status: number, error: CloudError): [number, unknown] => [status, { error }];
    const install = /^Install ([^:]+):(.+)$/.exec(auth ?? "");
    const installId = install && installs.get(install[1]!) === install[2] ? install[1]! : null;
    const session = /^Session (.+)$/.exec(auth ?? "");
    const signedIn = session ? sessions.get(session[1]!) ?? null : null;
    // plan 372 (Astra's review, 4 and 5): the session an install sends beside its own credential
    const held = typeof body.session === "string" ? sessions.get(body.session) ?? null : null;
    switch (path) {
      case "/v1/installs": {
        const made = { installId: id(), installSecret: secret() };
        installs.set(made.installId, made.installSecret);
        return [200, made];
      }
      case "/v1/checkout": {
        if (!installId) return fail(401, "unauthorized");
        if (held && subs.get(held.account)?.store === "apple") return fail(409, "already_subscribed");
        const plans = fake.plans("en");
        if (body.revision !== undefined && body.revision !== plans.revision) return fail(409, "offer_changed");
        const tier = fake.saysTier && typeof body.tier === "string" ? body.tier : "pro";
        if (!plans.tiers.some((t) => t.id === tier)) return fail(503, "unavailable");
        const interval = body.interval === "year" ? "year" : "month";
        const claimId = id(), claimSecret = secret();
        claims.set(claimId, { secret: claimSecret, install: installId, state: "pending", account: null, tier, interval });
        lastClaim = claimId;
        return [200, { claimId, claimSecret, checkoutUrl: fake.checkoutUrl, ...(fake.saysInterval ? { interval } : {}), ...(fake.saysTier ? { tier } : {}) }];
      }
      case "/v1/claims/status": {
        if (!installId) return fail(401, "unauthorized");
        const claim = claims.get(String(body.claimId));
        if (!claim || claim.secret !== body.claimSecret || claim.install !== installId) return [200, { state: "none", claimId: null }];
        return [200, { state: claim.state, claimId: body.claimId }];
      }
      case "/v1/claims/redeem": {
        if (!signedIn) return fail(401, "unauthorized");
        const claim = claims.get(String(body.claimId));
        if (!claim || claim.secret !== body.claimSecret) return fail(404, "not_found");
        if (claim.state === "pending") return fail(409, "claim_not_paid");
        if (claim.state === "redeemed" && claim.account !== signedIn.account) return fail(409, "claim_used");
        claim.state = "redeemed";
        claim.account = signedIn.account;
        if (!subs.has(signedIn.account)) subs.set(signedIn.account, subOf(claim, now()));
        // as the real Worker answers: the account's entitlement, so Pro can start without another call
        return [200, { token: await mint(signedIn.account) }];
      }
      // plan 344: Pro starts on the install that paid, with no code. The fake keeps one account per address, so a start
      // for an address is that address's account (the real Worker makes a new one, which a code to it later adopts):
      // tests set the account's subscription by its address either way
      case "/v1/claims/start": {
        if (!installId) return fail(401, "unauthorized");
        const claimId = String(body.claimId);
        const claim = claims.get(claimId);
        if (!claim || claim.secret !== body.claimSecret || claim.install !== installId) return fail(404, "not_found");
        if (claim.state === "pending") return fail(409, "claim_not_paid");
        if (claim.state === "redeemed" && started.get(claimId) !== claim.account) return fail(409, "claim_used");
        const email = typeof body.email === "string" ? body.email.toLowerCase() : "";
        if (claim.state === "paid") {
          const account = email ? accountOf(email) : id();
          started.set(claimId, account);
          claim.state = "redeemed";
          claim.account = account;
          if (!subs.has(account)) subs.set(account, subOf(claim, now()));
        }
        const token = secret();
        sessions.set(token, { account: claim.account!, email });
        // the codes' sender, as the Worker names it (plan 320 §4.7 item 1: the buying Mac knows its knock)
        return [200, { session: token, accountId: claim.account, token: await mint(claim.account!), codeFrom: STAND_IN_CODE_FROM }];
      }
      case "/v1/auth/code": {
        if (!installId) return fail(401, "unauthorized");
        const email = String(body.email).toLowerCase();
        codes.set(email, String(randomInt(0, 1_000_000)).padStart(6, "0"));
        // as the Worker answers: when the code expires, and who mailed it (none when only kept: plan 304)
        return [200, { expiresAt: now() + 10 * 60_000, ...(fake.mailFrom ? { from: fake.mailFrom } : {}) }];
      }
      // plan 320, the one-code design (A): a granted join's session, the device's own token (the same again: the same)
      case "/v1/auth/device": {
        if (!installId) return fail(401, "unauthorized");
        const email = String(body.email).toLowerCase();
        const grant = grants.get(String(body.joinId));
        const token = String(body.token);
        if (!grant || grant.email !== email || (grant.token !== null && grant.token !== token)) return fail(400, "code_invalid");
        grant.token = token;
        sessions.set(token, { account: accountOf(email), email });
        return [200, { session: token, accountId: accountOf(email), email }];
      }
      case "/v1/auth/code/verify": {
        if (!installId) return fail(401, "unauthorized");
        const email = String(body.email).toLowerCase();
        const code = codes.get(email);
        if (!code) return fail(400, "code_expired");
        if (code !== body.code) return fail(400, "code_invalid");
        codes.delete(email);
        const token = secret();
        sessions.set(token, { account: accountOf(email), email });
        return [200, { session: token, accountId: accountOf(email), email }];
      }
      // plan 320: Pro from the connected account itself. The stand-in trusts a token "stand-in:<email>:<nonce>" (a dev
      // run's and the tests' own), never a provider's; the nonce must be this install's, spent once
      case "/v1/auth/provider/nonce": {
        if (!installId) return fail(401, "unauthorized");
        const nonce = secret();
        nonces.set(nonce, installId);
        return [200, { nonce }];
      }
      case "/v1/auth/provider": {
        if (!installId) return fail(401, "unauthorized");
        const [kind, email, nonce] = String(body.idToken).split(":");
        if (kind !== "stand-in" || !email || !nonce || nonces.get(nonce) !== installId) return fail(400, "bad_request");
        nonces.delete(nonce);
        const address = email.toLowerCase();
        if (!accounts.has(address) || !subs.has(accountOf(address))) return [200, { pro: false }];
        const token = secret();
        sessions.set(token, { account: accountOf(address), email: address });
        return [200, { pro: true, session: token, accountId: accountOf(address), email: address }];
      }
      case "/v1/entitlement": {
        if (!signedIn) return fail(401, "unauthorized");
        return [200, { token: await mint(signedIn.account) }];
      }
      case "/v1/auth/signout": {
        if (!signedIn) return fail(401, "unauthorized");
        for (const [token, s] of sessions) if (s === signedIn) sessions.delete(token);
        return [200, { ok: true }];
      }
      case "/v1/portal":
        if (!signedIn) return fail(401, "unauthorized");
        return [200, { url: fake.portalUrl }];
      case "/v1/plans":
        // plan 308: a server from before it has no such route
        if (fake.noPlans) return fail(404, "not_found");
        return [200, fake.plans(String(body.lang ?? "en"))];
      case "/v1/subscription/change": {
        if (!signedIn) return fail(401, "unauthorized");
        const plans = fake.plans("en");
        if (body.revision !== plans.revision) return fail(409, "offer_changed");
        const sub = subs.get(signedIn.account);
        const rank = (id: string) => plans.known.find((t) => t.id === id)?.rank ?? -1;
        const target = plans.tiers.find((t) => t.id === body.tier);
        if (!sub?.interval || (body.interval !== undefined && body.interval !== sub.interval) || !target || target.rank <= rank(sub.tier ?? "pro") || !(sub.interval === "year" ? target.year : target.month)) return fail(409, "change_refused");
        sub.tier = target.id;
        return [200, { token: await mint(signedIn.account) }];
      }
      // plan 372: Pro through Apple. A pending purchase of this install's is made ready again (the same token, a new proof)
      case "/v1/apple/claim": {
        if (!installId) return fail(401, "unauthorized");
        if (held && subs.get(held.account)?.interval) return fail(409, "already_subscribed");
        // plan 461: for the length asked (none: monthly), a pending one offered again only for the same
        const interval = body.interval === "year" ? "year" : "month";
        const productId = APPLE_PRO_PRODUCTS[interval];
        const reused = [...claims].find(([, c]) => c.install === installId && c.state === "pending" && c.apple && c.interval === interval);
        const claimSecret = secret();
        if (reused) {
          reused[1].secret = claimSecret;
          return [200, { claimId: reused[0], claimSecret, appAccountToken: reused[1].apple, productId }];
        }
        const claimId = id(), appAccountToken = crypto.randomUUID();
        claims.set(claimId, { secret: claimSecret, install: installId, state: "pending", account: null, tier: "pro", interval, apple: appAccountToken });
        lastClaim = claimId;
        return [200, { claimId, claimSecret, appAccountToken, productId }];
      }
      case "/v1/apple/transactions": {
        if (!installId) return fail(401, "unauthorized");
        let tx: StandInAppleTx & { bundleId: string; productId: string };
        try {
          tx = JSON.parse(Buffer.from(String(body.jws).split(".")[1] ?? "", "base64url").toString("utf8"));
        } catch {
          return fail(400, "bad_request");
        }
        const bought = appleIntervalOf(tx.productId);
        if (tx.bundleId !== APPLE_BUNDLE_ID || !bought) return fail(400, "bad_request");
        const state = tx.expiresDate > now() ? "active" : "ended";
        const kept = fake.appleTransactions.get(tx.originalTransactionId);
        // on an account (its purchase started there): only that account's session has it, as the Worker's
        const owner = kept?.account ?? (kept?.claim ? claims.get(kept.claim)?.account : null) ?? null;
        if (owner) {
          if (owner !== held?.account) return fail(409, "already_linked");
          // a renewal (a crossgrade's too) moves the owner's subscription, as the Worker's row
          const sub = subs.get(owner);
          if (sub?.store === "apple" && tx.expiresDate > sub.periodEnd) subs.set(owner, { ...sub, periodEnd: tx.expiresDate, interval: bought });
          return [200, { state }];
        }
        const byToken = tx.appAccountToken ? [...claims].find(([, c]) => c.apple === tx.appAccountToken) : undefined;
        let claim = kept?.claim ?? byToken?.[0] ?? null;
        let k = claim ? claims.get(claim) : undefined;
        if (k && k.install !== installId) return fail(409, "already_linked");
        if (!k) {
          // none of its own: this install's pending purchase (the same product's first, then the newest), else the account
          // of the session it holds, else none (plan 461, as the Worker's)
          const mine = [...claims].reverse().filter(([, c]) => c.install === installId && c.state === "pending" && c.apple);
          const pick = mine.find(([, c]) => c.interval === bought) ?? mine[0];
          if (pick) [claim, k] = pick;
          else if (held) {
            fake.appleTransactions.set(tx.originalTransactionId, { account: held.account, claim: null });
            if (state === "active" && !subs.has(held.account)) subs.set(held.account, { status: "active", periodEnd: tx.expiresDate, tier: "pro", interval: bought, store: "apple" });
            return [200, { state }];
          } else return fail(404, "not_found");
        }
        if (!k || !claim) return fail(404, "not_found");
        fake.appleTransactions.set(tx.originalTransactionId, { account: k.account, claim });
        if (k.state === "pending" && state === "active") {
          k.state = "paid";
          // as the Worker's: the claim says what was bought, and until when
          k.interval = bought;
          k.periodEnd = tx.expiresDate;
        }
        // Astra's review, 11: the buying install's paid purchase, its proof given again
        if (k.state !== "paid" || state !== "active") return [200, { state }];
        k.secret = secret();
        return [200, { state, claim: { claimId: claim, claimSecret: k.secret } }];
      }
      case "/v1/ai/credential": {
        if (!signedIn) return fail(401, "unauthorized");
        if (!subs.has(signedIn.account)) return fail(403, "not_pro");
        const token = secret();
        const expiresAt = now() + 60 * 60_000;
        credentials.set(token, expiresAt);
        return [200, { token, expiresAt }];
      }
      default:
        return fail(404, "not_found");
    }
  }

  /**
   * Plan 345: the relay. Only `<RELAY_PATHS[upstream]><RELAY_ENDPOINTS[upstream]>` by POST, with a live credential this
   * stand-in issued (Anthropic's in x-api-key, the others' as a Bearer token), and a Dev mode key for that provider; the
   * answer is streamed back as the provider sent it. Redirects are never followed.
   */
  async function relay(req: IncomingMessage, res: ServerResponse, path: string, body: Buffer): Promise<void> {
    const fail = (status: number, error: CloudError) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error }));
    const upstream = (Object.keys(RELAY_PATHS) as RelayUpstream[]).find((u) => path === `${RELAY_PATHS[u]}${RELAY_ENDPOINTS[u]}`);
    if (!upstream || req.method !== "POST") return fail(404, "not_found");
    const given = upstream === "anthropic" ? req.headers["x-api-key"] : /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    const expires = typeof given === "string" ? credentials.get(given) : undefined;
    if (expires === undefined || expires <= now()) return fail(401, "unauthorized");
    const key = o.relay?.keys[upstream];
    if (!key) return fail(503, "unavailable");
    const beta = req.headers["anthropic-beta"];
    const headers: Record<string, string> =
      upstream === "anthropic"
        ? { "content-type": "application/json", "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION, ...(typeof beta === "string" ? { "anthropic-beta": beta } : {}) }
        : { "content-type": "application/json", authorization: `Bearer ${key}` };
    // Codex code review #3: the app hanging up (or the stand-in closing) cancels the provider's request too
    const abort = new AbortController();
    open.add(abort);
    res.on("close", () => abort.abort());
    try {
      let answer: Response;
      try {
        answer = await (o.relay?.fetch ?? fetch)(UPSTREAM[upstream], { method: "POST", headers, body: new Uint8Array(body), redirect: "error", signal: abort.signal });
      } catch {
        return fail(502, "upstream");
      }
      res.writeHead(answer.status, { "content-type": answer.headers.get("content-type") ?? "application/json" });
      if (!answer.body) return void res.end();
      // a stream broken on either side ends this answer, never the process
      await pipeline(Readable.fromWeb(answer.body as never), res).catch(() => res.destroy());
    } finally {
      open.delete(abort);
    }
  }

  /** plan 345: the relay's requests out, cancelled when the stand-in closes */
  const open = new Set<AbortController>();
  /** Codex code review #2: what a request may carry (a relay request's prompt included) */
  const MAX_BODY = 8 * 1024 * 1024;

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        res.writeHead(413, { "content-type": "application/json" }).end(JSON.stringify({ error: "too_large" }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("error", () => {});
    req.on("end", () => {
      if (size > MAX_BODY) return;
      const url = new URL(req.url ?? "/", "http://x");
      const path = url.pathname;
      if (o.relay && path.startsWith("/v1/ai/") && path !== "/v1/ai/credential") return void relay(req, res, path, Buffer.concat(chunks)).catch(() => res.destroy());
      let body: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        // Codex code review #2: only an object is a body (null, a number or a list read as an empty one)
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
      } catch {
        // an unreadable body is an empty one here
      }
      // plan 308: a GET's query, read as its body (the plans' language)
      if (req.method === "GET") body = Object.fromEntries(url.searchParams);
      const auth = req.headers.authorization ?? null;
      if (record) fake.calls.push({ path, auth, body });
      if (fake.down) {
        req.socket.destroy();
        return;
      }
      if (fake.redirectAll) {
        res.writeHead(307, { location: "https://elsewhere.example/steal" }).end();
        return;
      }
      const held = holds.get(path);
      holds.delete(path);
      void (held ?? Promise.resolve())
        .then(() => fake.onRequest?.(path))
        .then(() => route(path, auth, body))
        .then(([status, answer]) => {
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(answer));
      })
        // Codex code review #2: a request that breaks a route is answered 500, never an unhandled rejection
        .catch(() => {
          if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: "unavailable" }));
          else res.destroy();
        });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

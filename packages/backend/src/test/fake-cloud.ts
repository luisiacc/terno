import { randomBytes, randomInt } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { newSigningKey, signEntitlement, type CloudError, type TrustedKey } from "@terno/cloud-protocol";

/**
 * Plan 298's tests: Terno's server, faked on loopback with the protocol's routes (`@terno/cloud-protocol`), so the
 * backend's real client, network policy and fetch are what's tested. Creem is a call: `pay()` is the checkout completed.
 */
export interface FakeCloud {
  url: string;
  keys: TrustedKey[];
  /** every request, in order: its path and how it was authorized (`Install …`, `Session …`, or null) */
  calls: { path: string; auth: string | null; body: Record<string, unknown> }[];
  /** what the checkout URL is (fixed, so a test can match it) */
  checkoutUrl: string;
  /** plan 307: whether the checkout says what it sells (false: a server from before plan 307, monthly whatever's asked) */
  saysInterval: boolean;
  portalUrl: string;
  /** Creem completed the checkout: the latest claim (or that one) is paid */
  pay(claimId?: string): void;
  /** the server no longer has this purchase (voided, expired): its status is none, and redeeming it is not_found */
  forget(claimId: string): void;
  /** the last code mailed to that address */
  lastCode(email: string): string | null;
  /** plan 304: who the code is mailed from (null: kept, not mailed, as the dev outbox) */
  mailFrom: string | null;
  /** an account's subscription ends or changes (status as Creem's, reconciled) */
  subscription(email: string, sub: { status: "active" | "scheduled_cancel" | "past_due"; periodEnd: number } | null): void;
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
  close(): Promise<void>;
}

const id = () => randomBytes(12).toString("base64url");
const secret = () => randomBytes(32).toString("base64url");
const DAY = 24 * 60 * 60_000;

export async function startFakeCloud(o: { now?: () => number; checkoutUrl?: string; portalUrl?: string } = {}): Promise<FakeCloud> {
  const now = o.now ?? Date.now;
  const { privateKey, publicKey } = await newSigningKey();
  const keyId = "fake-1";
  const installs = new Map<string, string>();
  const claims = new Map<string, { secret: string; install: string; state: "pending" | "paid" | "redeemed"; account: string | null }>();
  const codes = new Map<string, string>();
  const sessions = new Map<string, { account: string; email: string }>();
  const accounts = new Map<string, string>();
  const subs = new Map<string, { status: "active" | "scheduled_cancel" | "past_due"; periodEnd: number }>();
  let lastClaim: string | null = null;
  const holds = new Map<string, Promise<void>>();

  const accountOf = (email: string) => {
    let account = accounts.get(email);
    if (!account) accounts.set(email, (account = id()));
    return account;
  };

  const fake: FakeCloud = {
    url: "",
    keys: [{ keyId, publicKey }],
    calls: [],
    checkoutUrl: o.checkoutUrl ?? "https://checkout.creem.io/test/terno-fake",
    saysInterval: true,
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
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };

  /** the account's entitlement, as the Worker signs it, or null without Pro */
  async function mint(account: string): Promise<string | null> {
    const sub = subs.get(account);
    if (!sub) return null;
    return signEntitlement({ v: 1, keyId, accountId: account, plan: "pro", status: sub.status, periodEnd: sub.periodEnd, graceUntil: sub.periodEnd + 7 * DAY, renews: sub.status === "active", issuedAt: now() }, privateKey);
  }

  async function route(path: string, auth: string | null, body: Record<string, unknown>): Promise<[number, unknown]> {
    const fail = (status: number, error: CloudError): [number, unknown] => [status, { error }];
    const install = /^Install ([^:]+):(.+)$/.exec(auth ?? "");
    const installId = install && installs.get(install[1]!) === install[2] ? install[1]! : null;
    const session = /^Session (.+)$/.exec(auth ?? "");
    const signedIn = session ? sessions.get(session[1]!) ?? null : null;
    switch (path) {
      case "/v1/installs": {
        const made = { installId: id(), installSecret: secret() };
        installs.set(made.installId, made.installSecret);
        return [200, made];
      }
      case "/v1/checkout": {
        if (!installId) return fail(401, "unauthorized");
        const claimId = id(), claimSecret = secret();
        claims.set(claimId, { secret: claimSecret, install: installId, state: "pending", account: null });
        lastClaim = claimId;
        return [200, { claimId, claimSecret, checkoutUrl: fake.checkoutUrl, ...(fake.saysInterval ? { interval: body.interval === "year" ? "year" : "month" } : {}) }];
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
        if (!subs.has(signedIn.account)) subs.set(signedIn.account, { status: "active", periodEnd: now() + 30 * DAY });
        // as the real Worker answers: the account's entitlement, so Pro can start without another call
        return [200, { token: await mint(signedIn.account) }];
      }
      case "/v1/auth/code": {
        if (!installId) return fail(401, "unauthorized");
        const email = String(body.email).toLowerCase();
        codes.set(email, String(randomInt(0, 1_000_000)).padStart(6, "0"));
        // as the Worker answers: when the code expires, and who mailed it (none when only kept: plan 304)
        return [200, { expiresAt: now() + 10 * 60_000, ...(fake.mailFrom ? { from: fake.mailFrom } : {}) }];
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
      case "/v1/ai/credential":
        if (!signedIn) return fail(401, "unauthorized");
        if (!subs.has(signedIn.account)) return fail(403, "not_pro");
        return [200, { token: secret(), expiresAt: now() + 60 * 60_000 }];
      default:
        return fail(404, "not_found");
    }
  }

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const path = new URL(req.url ?? "/", "http://x").pathname;
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>;
      } catch {
        // an unreadable body is an empty one here
      }
      const auth = req.headers.authorization ?? null;
      fake.calls.push({ path, auth, body });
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
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

import { describe, expect, it, vi } from "vitest";
import { L } from "@terno/i18n";
import type { Server } from "node:http";
import { createServer as netServer } from "node:net";
import { listenLoopback, openLoopback, pkce } from "./oauth-loopback";
import { createOAuthSession } from "./oauth-session";
import { ProviderAuthError, ProviderError, type ProviderContext } from "./types";

// Plan 259: the loopback and the refresh session every OAuth provider shares (Gmail's tests cover their behaviour in
// depth); here, what a second provider relies on: its own redirect host, refusals and words.
const page = (ok: boolean, key: string) => `${ok}:${key}`;

// the ::1 cases need IPv6 on the machine; without it, 127.0.0.1 alone is used and they don't apply
const ipv6 = await new Promise<boolean>((resolve) => {
  const s = netServer();
  s.once("error", () => resolve(false));
  s.listen(0, "::1", () => s.close(() => resolve(true)));
});
// every listener the loopback makes, to see that close() let go of them
const made = vi.hoisted(() => [] as Server[]);
vi.mock("node:http", async (original) => {
  const http = await original<typeof import("node:http")>();
  return { ...http, createServer: (...args: Parameters<typeof http.createServer>) => { const s = http.createServer(...args); made.push(s); return s; } };
});

function open(redirectHost: "127.0.0.1" | "localhost", state = "s1", redirectPath: "/callback" | "" = "/callback") {
  let opened!: URL;
  const loopback = openLoopback({
    provider: "microsoft", authorize: "https://login.example.test/authorize", state, redirectHost, redirectPath, page, signal: new AbortController().signal,
    params: { client_id: "public-client", response_type: "code", state, prompt: "select_account" },
    refused: (error, description) => ({ page: "backend.oauth.denied", error: new ProviderError(`refused ${error} ${description ?? "-"}`, false) }),
    invalid: () => new ProviderError("invalid", false), invalidPage: "backend.oauth.invalid",
    openExternal: async (url) => { opened = new URL(url); },
  });
  const ready = async () => { while (!opened) await new Promise((r) => setTimeout(r, 5)); return opened; };
  return { loopback, ready };
}

describe("the shared OAuth loopback (plan 259)", () => {
  it("names the redirect host the provider matches, listening on 127.0.0.1, and hands back its code", async () => {
    const { loopback, ready } = open("localhost");
    try {
      const url = await ready();
      const redirect = new URL(url.searchParams.get("redirect_uri")!);
      expect(redirect.hostname).toBe("localhost");
      expect(url.searchParams.get("client_id")).toBe("public-client");
      expect(url.searchParams.get("prompt")).toBe("select_account");
      // a forged state is answered and ignored
      expect((await fetch(`http://127.0.0.1:${redirect.port}/callback?state=forged&code=x`)).status).toBe(400);
      const answer = await fetch(`http://127.0.0.1:${redirect.port}/callback?state=s1&code=the-code`);
      expect(await answer.text()).toBe("true:backend.oauth.back");
      expect(await loopback.code).toEqual({ code: "the-code", redirectUri: `http://localhost:${redirect.port}/callback` });
    } finally { await loopback.close(); }
  });

  it("Codex code review #1: a redirect with no path (Entra's registered http://localhost) is answered at the root", async () => {
    const { loopback, ready } = open("localhost", "s1", "");
    try {
      const url = await ready();
      const port = new URL(url.searchParams.get("redirect_uri")!).port;
      expect(url.searchParams.get("redirect_uri")).toBe(`http://localhost:${port}`);
      expect((await fetch(`http://127.0.0.1:${port}/callback?state=s1&code=x`)).status).toBe(404);
      expect(await (await fetch(`http://127.0.0.1:${port}/?state=s1&code=the-code`)).text()).toBe("true:backend.oauth.back");
      expect(await loopback.code).toEqual({ code: "the-code", redirectUri: `http://localhost:${port}` });
    } finally { await loopback.close(); }
  });

  it("a provider's refusal reaches the page and the caller in its own words; a malformed answer is invalid", async () => {
    const first = open("127.0.0.1");
    try {
      const port = new URL((await first.ready()).searchParams.get("redirect_uri")!).port;
      const refused = first.loopback.code.catch((error: unknown) => error);
      expect(await (await fetch(`http://127.0.0.1:${port}/callback?state=s1&error=interaction_required&error_description=AADSTS65001%3A+admin+consent`)).text()).toBe("false:backend.oauth.denied");
      expect(String(await refused)).toContain("refused interaction_required AADSTS65001: admin consent");
    } finally { await first.loopback.close(); }
    const second = open("127.0.0.1");
    try {
      const port = new URL((await second.ready()).searchParams.get("redirect_uri")!).port;
      const invalid = second.loopback.code.catch((error: unknown) => error);
      await fetch(`http://127.0.0.1:${port}/callback?state=s1&error=x&code=y`);
      expect(String(await invalid)).toContain("invalid");
    } finally { await second.loopback.close(); }
  });

  it.skipIf(!ipv6)("holds its port on ::1 too: a browser that tries localhost's ::1 first reaches this sign-in, never another program", async () => {
    const { loopback, ready } = open("localhost");
    try {
      const port = new URL((await ready()).searchParams.get("redirect_uri")!).port;
      expect(await (await fetch(`http://[::1]:${port}/callback?state=s1&code=the-code`)).text()).toBe("true:backend.oauth.back");
      expect(await loopback.code).toEqual({ code: "the-code", redirectUri: `http://localhost:${port}/callback` });
    } finally { await loopback.close(); }
  });

  it.skipIf(!ipv6)("a port another program holds on ::1 is passed over for one free on both", async () => {
    const other = netServer();
    const taken = await new Promise<number>((resolve) => other.listen(0, "::1", () => resolve((other.address() as { port: number }).port)));
    const tried: number[] = [];
    try {
      const { port, servers } = await listenLoopback(() => {}, () => { const next = tried.length ? 0 : taken; tried.push(next); return next; });
      try {
        expect(tried).toEqual([taken, 0]);
        expect(port).not.toBe(taken);
        expect(servers.map((s) => (s.address() as { address: string }).address).sort()).toEqual(["127.0.0.1", "::1"]);
      } finally { await Promise.all(servers.map((s) => new Promise((r) => s.close(r)))); }
    } finally { await new Promise((r) => other.close(r)); }
  });

  it("closed while still binding (a cancelled sign-in), it leaves no port open and never opens the browser", async () => {
    made.length = 0;
    const opened: string[] = [];
    const loopback = openLoopback({
      provider: "microsoft", authorize: "https://login.example.test/authorize", state: "s1", redirectHost: "localhost", redirectPath: "", page, signal: new AbortController().signal,
      params: {}, refused: () => ({ page: "backend.oauth.denied", error: new Error("refused") }), invalid: () => new Error("invalid"), invalidPage: "backend.oauth.invalid",
      openExternal: async (url) => void opened.push(url),
    });
    await loopback.close();
    // from the moment close() returns, nothing of it ever listens (the bind may still have been under way)
    let heard = 0;
    for (let i = 0; i < 30; i++) {
      heard += made.filter((s) => s.listening).length;
      await new Promise((r) => setImmediate(r));
    }
    expect(made.length).toBeGreaterThan(0);
    expect(heard).toBe(0);
    expect(opened).toEqual([]);
  });

  it("makes a fresh PKCE pair and state each time", async () => {
    const [a, b] = await Promise.all([pkce(), pkce()]);
    expect(a.verifier).not.toBe(b.verifier);
    expect(a.state).not.toBe(b.state);
    expect(a.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("the shared refresh session (plan 259)", () => {
  const words = { reconnect: () => L("errors.microsoft.notYet"), clientUnread: () => L("errors.gmail.clientUnread"), stale: () => L("errors.gmail.refreshFailed", { status: 200 }) };

  it("a public client (no secret) refreshes with the provider's own exchange and keeps the rotated token", async () => {
    let durable = "refresh-1";
    const seen: { clientSecret: string | null }[] = [];
    const ctx = {
      getSecret: async () => durable,
      replaceSecret: async (_name: string, expected: string, next: string) => { if (durable !== expected && durable !== next) return false; durable = next; return true; },
      oauthClient: async () => ({ clientId: "public-client", clientSecret: null }),
    } as unknown as ProviderContext;
    const session = createOAuthSession(ctx, {
      token: { endpoint: "oauth-token", purpose: "refresh" }, messages: words,
      exchange: async (input) => { seen.push(input); return { accessToken: "access-1", refreshToken: "refresh-2", expiresAt: Date.now() + 3_600_000, refreshAt: Date.now() + 3_000_000 }; },
    });
    expect(await session.get()).toBe("access-1");
    expect(await session.get()).toBe("access-1");
    expect(seen).toHaveLength(1);
    expect(seen[0]!.clientSecret).toBeNull();
    expect(durable).toBe("refresh-2");
    session.close();
  });

  it("plan 293 (CASA 2.2.1): a dead grant (invalid_grant) keeps no access token, and the context hears it to delete the refresh token", async () => {
    let now = Date.now();
    const answers: (() => Promise<{ accessToken: string; refreshToken: string; expiresAt: number; refreshAt: number }>)[] = [
      async () => ({ accessToken: "access-1", refreshToken: "refresh-1", expiresAt: now + 3_600_000, refreshAt: now + 1 }),
      async () => { throw new ProviderAuthError(L("errors.gmail.revoked"), undefined, { grantRejected: true }); },
      async () => { throw new ProviderError(L("errors.gmail.refreshFailed", { status: 503 }), true); },
    ];
    const reported: ProviderAuthError[] = [];
    const exchanged: string[] = [];
    const ctx = {
      getSecret: async () => "refresh-1",
      replaceSecret: async () => true,
      oauthClient: async () => ({ clientId: "client", clientSecret: null }),
      tokenResult: async (_generation: number, error?: ProviderAuthError) => void (error && reported.push(error)),
    } as unknown as ProviderContext;
    const session = createOAuthSession(ctx, { token: { endpoint: "oauth-token", purpose: "refresh" }, messages: words, exchange: async (input) => (exchanged.push(input.refreshToken), answers.shift()!()) });
    expect(await session.get()).toBe("access-1");
    // the access token is due: the refresh is refused for good
    now += 10;
    vi.spyOn(Date, "now").mockReturnValue(now);
    await expect(session.get()).rejects.toMatchObject({ grantRejected: true });
    expect(reported).toEqual([expect.objectContaining({ grantRejected: true })]);
    // nothing cached is handed out after it: the next demand goes back to the token endpoint
    await expect(session.get()).rejects.toMatchObject({ retryable: true });
    expect(exchanged).toEqual(["refresh-1", "refresh-1", "refresh-1"]);
    // a transient failure is not a dead grant: nothing more reported
    expect(reported).toHaveLength(1);
    vi.restoreAllMocks();
    session.close();
  });

  it("no client for the account asks for a sign-in in the provider's words", async () => {
    const ctx = { getSecret: async () => "refresh-1", replaceSecret: async () => true } as unknown as ProviderContext;
    const session = createOAuthSession(ctx, { token: { endpoint: "oauth-token", purpose: "refresh" }, messages: words, exchange: async () => { throw new Error("unreached"); } });
    const refusal = await session.get().catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(ProviderAuthError);
    expect((refusal as ProviderAuthError).i18n?.key).toBe("errors.microsoft.notYet");
    session.close();
  });
});

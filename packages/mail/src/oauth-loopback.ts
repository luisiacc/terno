// Plan 259: the RFC 8252 installed-app sign-in every OAuth provider shares (lifted out of connectGmail): a one-shot
// HTTP listener on a free loopback port (127.0.0.1 and ::1 both), PKCE S256 and a random state. The redirect is accepted only with the matching
// state; anything else is answered and ignored, so a forged or stale redirect can't end the flow.
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { signInLog, type SignInProvider } from "./login-log";
import { callbackPage, type CallbackKey } from "./oauth-page";
import { readRedirect, type OpenCodeReceiver } from "./oauth-receiver";

export { pkce } from "./oauth-receiver";

export interface LoopbackAuthorization {
  /** whose sign-in, for its log lines (plan 293) */
  provider: SignInProvider;
  /** the provider's authorize endpoint */
  authorize: string;
  /** every query parameter but redirect_uri (state and the PKCE challenge among them) */
  params: Record<string, string>;
  state: string;
  /**
   * The host the redirect names. The listener is on 127.0.0.1 either way; Google takes it as written, and Microsoft
   * matches a desktop client's loopback port only for `localhost` (plan 259).
   */
  redirectHost: "127.0.0.1" | "localhost";
  /**
   * The path the redirect names, as the app registration has it: Google's `/callback`; Microsoft's none, since Entra
   * matches the registered `http://localhost` by its path too and ignores only the port (Codex code review #1).
   */
  redirectPath: "/callback" | "";
  /** the page the browser shows after the redirect */
  page: (ok: boolean, key: CallbackKey) => string;
  /**
   * A single, well-formed ?error=: what the page says and what the caller hears. `description` is the provider's
   * error_description (at most 1 KiB, never shown as is): Microsoft names an administrator's refusal only there (AADSTS65001)
   */
  refused(error: string, description: string | null): { page: CallbackKey; error: Error };
  /** a malformed answer (several errors, an error beside a code, no code) */
  invalid(): Error;
  /** what the page says to a malformed or forged answer (it names the provider) */
  invalidPage: CallbackKey;
  openExternal(url: string): Promise<void>;
  /** the flow's signal: once aborted, the browser is never opened */
  signal: AbortSignal;
}

const listen = (server: Server, port: number, host: string) =>
  new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port, host, exclusive: true }, () => {
      server.off("error", reject);
      resolve((server.address() as AddressInfo).port);
    });
  });

const shut = (server: Server) => {
  server.closeAllConnections();
  return new Promise<void>((resolve) => server.close(() => resolve()));
};

/**
 * One free port, held on 127.0.0.1 and on ::1. A redirect to `localhost` goes to ::1 first on macOS, so a port free only
 * on 127.0.0.1 could hand the sign-in to another program listening on ::1 at that port. When ::1 is taken there, another
 * port is tried; with no IPv6 on the machine, nothing can hold ::1 and 127.0.0.1 alone is enough. `ports` picks each
 * try's port (0 lets the system choose; tests name a taken one).
 */
export async function listenLoopback(handler: RequestListener, ports: () => number = () => 0, tries = 10): Promise<{ port: number; servers: Server[] }> {
  for (let i = 0; i < tries; i++) {
    const v4 = createServer(handler);
    let port: number;
    try {
      port = await listen(v4, ports(), "127.0.0.1");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") continue;
      throw error;
    }
    const v6 = createServer(handler);
    try {
      await listen(v6, port, "::1");
      return { port, servers: [v4, v6] };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EADDRNOTAVAIL" || code === "EAFNOSUPPORT") return { port, servers: [v4] };
      await shut(v4);
      if (code !== "EADDRINUSE") throw error;
    }
  }
  throw new Error(`No loopback port was free on both 127.0.0.1 and ::1 after ${tries} tries`);
}

/** Starts listening and opens the browser; `code` settles with the redirect's answer; `close` ends the listener. */
export function openLoopback(a: LoopbackAuthorization): { code: Promise<{ code: string; redirectUri: string }>; close(): Promise<void> } {
  let port = 0;
  let closed = false;
  let settled = false;
  let bound: Promise<{ port: number; servers: Server[] } | null> = Promise.resolve(null);
  const redirectUri = (port: number) => `http://${a.redirectHost}:${port}${a.redirectPath}`;
  const code = new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
    const handler: RequestListener = (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== (a.redirectPath || "/")) return void res.writeHead(404).end();
      const done = (ok: boolean, msg: CallbackKey) => {
        res.writeHead(ok ? 200 : 400, { "content-type": "text/html; charset=utf-8" });
        res.end(a.page(ok, msg));
      };
      const answer = readRedirect(url, a);
      if (!answer) {
        signInLog.callback(a.provider, "mismatch");
        done(false, a.invalidPage);
        return; // ignore forged/stale redirects, keep waiting for the real one
      }
      if (settled) return void res.writeHead(409).end();
      settled = true;
      if ("error" in answer) {
        signInLog.callback(a.provider, answer.page ? "error" : "malformed");
        done(false, answer.page ?? a.invalidPage);
        reject(answer.error);
        return;
      }
      signInLog.callback(a.provider, "code");
      done(true, "backend.oauth.back");
      resolve({ code: answer.code, redirectUri: redirectUri(port) });
    };
    const binding = listenLoopback(handler);
    // close() waits for the bind, so a sign-in cancelled while binding never leaves a port open behind it
    bound = binding.catch(() => null);
    binding.then(
      (b) => {
        port = b.port;
        if (closed) return;
        for (const server of b.servers) server.on("error", reject);
        if (a.signal.aborted) return;
        signInLog.authorize(a.provider, port, a.redirectHost);
        const params = new URLSearchParams({ ...a.params, redirect_uri: redirectUri(port) });
        void Promise.resolve().then(() => a.openExternal(`${a.authorize}?${params}`)).catch(reject);
      },
      reject,
    );
  });
  return {
    code,
    async close() {
      closed = true;
      const b = await bound;
      await Promise.all((b?.servers ?? []).map(shut));
    },
  };
}

/**
 * How each provider's desktop client is registered: Google takes 127.0.0.1 and a path; Microsoft matches a desktop
 * client's loopback port only for `localhost`, by its registered path (none) (plan 259, Codex code review #1).
 */
const LOOPBACK: Record<SignInProvider, Pick<LoopbackAuthorization, "redirectHost" | "redirectPath" | "invalidPage">> = {
  google: { redirectHost: "127.0.0.1", redirectPath: "/callback", invalidPage: "backend.oauth.invalid" },
  microsoft: { redirectHost: "localhost", redirectPath: "", invalidPage: "backend.oauth.microsoftInvalid" },
};

/** The desktop's receiver (plan 370): the loopback, the system browser opened on the authorization. */
export function loopbackReceiver(openExternal: (url: string) => Promise<void>): OpenCodeReceiver {
  return async (a) => {
    const page = await a.flow.wait(callbackPage());
    return openLoopback({ ...a, ...LOOPBACK[a.provider], page, openExternal, signal: a.flow.signal });
  };
}

import { errorResponse, type CloudError } from "@terno/cloud-protocol";

/**
 * Plan 298 §4, revision 6: the one way the backend talks to Terno's server. Every request goes through the network
 * policy (`fetchFor("cloud")`), to the configured origin only (a path can't point it anywhere else), and never follows
 * a redirect: a credential sent to Terno's server goes nowhere else.
 */

/** How long one request may take before it counts as the server not answering. */
export const CLOUD_TIMEOUT_MS = 15_000;

/** What went wrong: the server's own code, or that it couldn't be reached or said something unreadable. */
export type CloudFailure = CloudError | "network";

export class CloudRequestError extends Error {
  constructor(
    readonly code: CloudFailure,
    readonly status: number,
    /** for `ai_guard` and `too_many_tries`: when it may be tried again (ms) */
    readonly until?: number,
    /** plan 320 §5.2: the server's clock, on `clock` */
    readonly time?: number,
    /** plan 320 §4.4: the account's current epoch, on `not_member` */
    readonly epoch?: number,
    /** plan 320 §4.7 item 5: on `pairing_busy`, the install showing the code */
    readonly opener?: string,
  ) {
    super(`Terno's server: ${code} (${status})`);
    this.name = "CloudRequestError";
  }
}

/** Who a request is made as: this install (before any account), or the signed-in Terno account. */
export type CloudAuth = { install: { id: string; secret: string } } | { session: string } | null;

function authorization(auth: CloudAuth): string | null {
  if (!auth) return null;
  return "install" in auth ? `Install ${auth.install.id}:${auth.install.secret}` : `Session ${auth.session}`;
}

/** The parse half of a cloud-protocol schema (the backend reads every answer through one). */
interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

/** A configured cloud origin: HTTPS anywhere, or plain HTTP on loopback (a local server while it's built). */
export function cloudOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (url.protocol === "https:") return url.origin;
  if (url.protocol === "http:" && (host === "127.0.0.1" || host === "localhost" || host === "[::1]")) return url.origin;
  return null;
}

export class CloudClient {
  constructor(
    readonly origin: string,
    /** the policy's fetch for purpose "cloud" */
    private readonly send: typeof fetch,
  ) {}

  /** POSTs `body` to `path` on Terno's server and reads the answer with `schema`; a refusal is a CloudRequestError. */
  post<T>(path: `/v1/${string}`, body: unknown, schema: Schema<T>, auth: CloudAuth, signal?: AbortSignal): Promise<T> {
    return this.request("POST", path, JSON.stringify(body ?? {}), schema, auth, signal);
  }

  /**
   * Plan 320 §4.2: POSTs `body` exactly as given (a signature covers its bytes), with the share routes' own headers
   * (`x-terno-sig`).
   */
  postText<T>(path: `/v1/${string}`, body: string, schema: Schema<T>, auth: CloudAuth, o: { signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<T> {
    return this.request("POST", path, body, schema, auth, o.signal, o.headers);
  }

  /** Plan 308: GETs what Terno's server says to anyone (its plans): no credential is ever sent with it. */
  get<T>(path: `/v1/${string}`, schema: Schema<T>, signal?: AbortSignal): Promise<T> {
    return this.request("GET", path, undefined, schema, null, signal);
  }

  private async request<T>(method: "GET" | "POST", path: `/v1/${string}`, body: string | undefined, schema: Schema<T>, auth: CloudAuth, signal?: AbortSignal, extra?: Record<string, string>): Promise<T> {
    const url = new URL(path, this.origin);
    // pinned: whatever the path, the request stays on the configured server
    if (url.origin !== this.origin) throw new CloudRequestError("bad_request", 0);
    const headers: Record<string, string> = { ...extra, accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    const credential = authorization(auth);
    if (credential) headers.authorization = credential;
    const timeout = AbortSignal.timeout(CLOUD_TIMEOUT_MS);
    let res: Response;
    try {
      res = await this.send(url, { method, headers, body, redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch (error) {
      if (signal?.aborted) throw error;
      // offline, refused, timed out, or a redirect the policy refused: the server isn't reachable as configured
      throw new CloudRequestError("network", 0);
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      // an empty or non-JSON body: read below as unreadable
    }
    if (!res.ok) {
      const parsed = errorResponse.safeParse(json);
      if (parsed.success) throw new CloudRequestError(parsed.data.error, res.status, parsed.data.until, parsed.data.time, parsed.data.epoch, parsed.data.opener);
      // review 2026-11-28 (Astra #6): only the server's own words change the app's state; a gateway's bare 403 or 404 is
      // something in the way, retried later, never a sign-out or "no Pro"
      throw new CloudRequestError("unavailable", res.status);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new CloudRequestError("unavailable", res.status);
    return parsed.data;
  }
}

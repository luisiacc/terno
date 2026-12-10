// Plan 370: how an installed app's OAuth sign-in gets its authorization code back, without Node. The desktop's
// receiver is the RFC 8252 loopback (oauth-loopback.ts); the phone's is the system's sign-in sheet
// (ASWebAuthenticationSession, Custom Tabs) on a registered redirect. Either way the redirect is accepted only with
// this flow's state, and PKCE S256 binds the code to the verifier that never leaves the app.
import type { SignInProvider } from "./login-log";
import type { SignInFlow } from "./oauth-flow";

/** One sign-in's authorization request, everything but the redirect, which is the receiver's to name. */
export interface CodeAuthorization {
  /** whose sign-in: picks the receiver's registered redirect and names its log lines */
  provider: SignInProvider;
  /** the provider's authorize endpoint */
  authorize: string;
  /** every query parameter but redirect_uri (state and the PKCE challenge among them) */
  params: Record<string, string>;
  state: string;
  /**
   * A single, well-formed ?error=: what the caller hears (and the loopback's page says). `description` is the
   * provider's error_description (at most 1 KiB, never shown as is).
   */
  refused(error: string, description: string | null): { page: import("./oauth-page").CallbackKey; error: Error };
  /** a malformed answer (several errors, an error beside a code, no code) */
  invalid(): Error;
  /** the sign-in's own end (its deadline or its caller's cancel) */
  flow: SignInFlow;
}

/** The code the redirect carried, and the redirect it came to (the token exchange repeats it). */
export interface ReceivedCode { code: string; redirectUri: string }

export interface CodeReceiver {
  code: Promise<ReceivedCode>;
  /** ends the receiver (a listener closed, a sheet dismissed); safe to call more than once */
  close(): Promise<void>;
}

/** Opens the browser on the authorization and waits for its redirect. */
export type OpenCodeReceiver = (authorization: CodeAuthorization) => Promise<CodeReceiver>;

/**
 * Opens the receiver within the flow: a cancel or the deadline while it's still opening ends the sign-in at once, and
 * a receiver that opens after that is closed (no listener or sheet left behind) (Astra review #2).
 */
export async function openWithin(open: OpenCodeReceiver, authorization: CodeAuthorization): Promise<CodeReceiver> {
  const opening = open(authorization);
  try {
    return await authorization.flow.wait(opening);
  } catch (error) {
    void opening.then((late) => late.close(), () => {});
    throw error;
  }
}

/**
 * The redirect's answer, judged the same way by every receiver: the matching state, then exactly one error or exactly
 * one non-empty code. Returns null for a redirect that isn't this flow's (a forged or stale state), which a listener
 * answers and ignores; a sheet that got it has nothing else to wait for and treats it as invalid.
 */
export function readRedirect(url: URL, a: Pick<CodeAuthorization, "state" | "refused" | "invalid">): { code: string } | { error: Error; page: import("./oauth-page").CallbackKey | null } | null {
  if (url.searchParams.get("state") !== a.state) return null;
  const errors = url.searchParams.getAll("error");
  if (errors.length) {
    if (errors.length !== 1 || !errors[0] || url.searchParams.has("code")) return { error: a.invalid(), page: null };
    const refusal = a.refused(errors[0], url.searchParams.get("error_description")?.slice(0, 1024) ?? null);
    return { error: refusal.error, page: refusal.page };
  }
  const code = url.searchParams.get("code");
  if (!code?.trim() || url.searchParams.getAll("code").length !== 1) return { error: a.invalid(), page: null };
  return { code };
}

const b64url = (bytes: Uint8Array) => {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** A fresh PKCE verifier and its S256 challenge, and the state that ties the redirect to this flow (WebCrypto). */
export async function pkce(): Promise<{ verifier: string; challenge: string; state: string }> {
  const verifier = b64url(random(48));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return { verifier, challenge: b64url(digest), state: b64url(random(24)) };
}

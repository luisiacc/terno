// Plan 370: Google's installed-app sign-in without Node, for every host that has a code receiver (the desktop's
// loopback in gmail.ts, the phone's sign-in sheet).
import { L } from "@terno/i18n";
import { signInLog } from "./login-log";
import { idTokenOf, validTokenResponse } from "./oauth-flow";
import { openWithin, pkce, type OpenCodeReceiver } from "./oauth-receiver";
import { readGoogleIdentity, withGoogleSignIn } from "./gmail-web";
import { GMAIL_SCOPES as SCOPES, GOOGLE_CALENDAR_SCOPES, GOOGLE_AVAILABILITY_SCOPE, GOOGLE_ENDPOINTS, type GmailEndpoints } from "./gmail-api";
import { ProviderError, type GmailConnectResult, type AccountRequests } from "./types";

export interface GmailSignInOptions {
  clientId: string;
  clientSecret: string | null;
  signal?: AbortSignal;
  endpoints?: Partial<GmailEndpoints>;
  timeoutMs?: number;
  /** the backend's network-policy fetch (purpose "mail") */
  fetch: typeof fetch;
  google?: Pick<AccountRequests, "request">;
  /** pre-selects the account on Google's consent screen (re-verifying an owner) */
  loginHint?: string;
  /** Only an existing-account caller that will prove the stored grant may accept true wire omission. */
  allowOmittedRefreshToken?: boolean;
  /** plan 475: ask for the calendar too (GOOGLE_CALENDAR_SCOPES); what was granted is the caller's to check */
  calendar?: boolean;
  /** plan 320: Terno's one-time value for this sign-in, so its ID token proves this install's own sign-in to Terno */
  nonce?: string;
}

/**
 * Google's installed-app sign-in: PKCE S256 and a random state, the code received by the host's receiver (the
 * desktop's loopback, the phone's sign-in sheet), exchanged for an offline grant.
 */
export async function connectGmailWith(options: GmailSignInOptions, open: OpenCodeReceiver): Promise<GmailConnectResult> {
  return withGoogleSignIn({ fetch: options.fetch, google: options.google, signal: options.signal, timeoutMs: options.timeoutMs ?? 300_000 }, async (flow) => {
    const ep = { ...GOOGLE_ENDPOINTS, ...options.endpoints };
    // plan 258: always exactly these, in every build (plan 475: with the calendar's when connecting one)
    const requestedScopes = options.calendar ? [...SCOPES, ...GOOGLE_CALENDAR_SCOPES, GOOGLE_AVAILABILITY_SCOPE] : [...SCOPES];
    const { verifier, challenge, state } = await flow.wait(pkce());
    const invalid = () => new ProviderError(L("errors.google.invalidResponse"), false);
    const receiver = await openWithin(open, {
      provider: "google", authorize: ep.auth, state, invalid, flow,
      params: {
        client_id: options.clientId,
        response_type: "code",
        scope: requestedScopes.join(" "),
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
        access_type: "offline",
        prompt: "consent",
        ...(options.loginHint && { login_hint: options.loginHint }),
        ...(options.nonce && { nonce: options.nonce }),
      },
      refused: (error) => {
        const adminPolicy = error === "admin_policy_enforced";
        return { page: adminPolicy ? "errors.google.adminPolicy" : "backend.oauth.denied", error: adminPolicy ? new ProviderError(L("errors.google.adminPolicy"), false) : error === "access_denied" ? new ProviderError(L("errors.google.denied"), false) : invalid() };
      },
    });
    try {
      const code = await flow.wait(receiver.code);
      const body = new URLSearchParams({ client_id: options.clientId, code: code.code, code_verifier: verifier, grant_type: "authorization_code", redirect_uri: code.redirectUri });
      if (options.clientSecret) body.set("client_secret", options.clientSecret);
      // plan 293 (CASA 6.5.1): the request and its answer are logged, every secret value redacted
      const tokens = await flow.json(ep.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body }, { endpoint: "oauth-token", purpose: "authorization-code" }).catch((error: unknown) => {
        signInLog.tokenExchange("google", ep.token, { error });
        throw error;
      });
      signInLog.tokenExchange("google", ep.token, { tokens });
      if (!validTokenResponse(tokens, { allowOmittedRefreshToken: options.allowOmittedRefreshToken })) throw new ProviderError(L("errors.google.invalidResponse"), false);
      const grantedScopes = typeof tokens.scope === "string" ? tokens.scope.split(/\s+/).filter(Boolean) : requestedScopes;
      if (!grantedScopes.includes("https://www.googleapis.com/auth/gmail.modify") && !grantedScopes.includes("https://mail.google.com/")) throw new ProviderError(L("errors.google.mailScopeRequired"), false);
      const identity = await readGoogleIdentity(tokens.access_token, ep, flow);
      return { ...identity, refreshToken: (tokens.refresh_token as string | undefined) ?? null, grantedScopes, ...idTokenOf(tokens) };
    } finally {
      await receiver.close();
    }
  });
}


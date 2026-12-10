// Plan 370: Microsoft's endpoints and the rotating refresh-token session Graph runs on, without Node (desktop and
// phone).
import { L } from "@terno/i18n";
import { MICROSOFT_SCOPES, microsoftMailGranted } from "./microsoft-scopes";
import { exchangeOAuthRefresh, type OAuthRefreshExchange, type OAuthRefreshOptions } from "./oauth-refresh";
import { createOAuthSession, type OAuthSession } from "./oauth-session";
import { ProviderAuthError, ProviderError, type ProviderContext } from "./types";

/** Where Microsoft's sign-in and Graph live; tests and the dev backend move them to a synthetic Microsoft. */
export interface MicrosoftEndpoints {
  authorize: string;
  token: string;
  /** Graph's v1.0 root */
  graph: string;
}

export const MICROSOFT_ENDPOINTS: MicrosoftEndpoints = {
  authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
  token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
  graph: "https://graph.microsoft.com/v1.0",
};

export const microsoftInvalid = () => new ProviderError(L("errors.microsoft.invalidResponse"), false);

/** Grant answers that mean signing in again: expired or revoked, or a tenant now asking for MFA or consent. */
const REFUSED_GRANTS = new Set(["invalid_grant", "interaction_required", "consent_required"]);

/** One refresh at Microsoft's token endpoint; the new refresh token it returns replaces the old one. */
export function exchangeMicrosoftRefresh(options: OAuthRefreshOptions): Promise<OAuthRefreshExchange> {
  return exchangeOAuthRefresh(options, {
    request: { endpoint: "microsoft-token", purpose: "refresh" },
    params: { scope: MICROSOFT_SCOPES.join(" ") },
    // plan 293: only invalid_grant says the refresh token itself is dead (expired or revoked); MFA or consent asks the
    // user to act on a grant that may still be good, so that one is kept
    refused: (status, body, evidence) => status === 400 && REFUSED_GRANTS.has(body.error as string) ? new ProviderAuthError(L("errors.microsoft.revoked"), evidence, { grantRejected: body.error === "invalid_grant" }) : null,
    scopes: (granted) => microsoftMailGranted(granted) ? null : new ProviderAuthError(L("errors.microsoft.permissionRequired")),
    invalid: microsoftInvalid,
    failed: (status) => L("errors.microsoft.refreshFailed", { status }),
  });
}

/** What the Graph provider (stage 2) gets its access tokens from: the account's stored, rotating refresh token. */
export function createMicrosoftSession(ctx: ProviderContext, options: { endpoints?: Partial<MicrosoftEndpoints> } = {}): OAuthSession {
  const ep = { ...MICROSOFT_ENDPOINTS, ...options.endpoints };
  return createOAuthSession(ctx, {
    token: { endpoint: "microsoft-token", purpose: "refresh" },
    exchange: ({ refreshToken, clientId, clientSecret, signal, generation, admission, run }) =>
      exchangeMicrosoftRefresh({ fetch: ctx.fetch, url: ep.token, clientId, clientSecret, refreshToken, signal, requests: ctx.requests, generation, admission, run }),
    messages: { reconnect: () => L("errors.microsoft.reconnect"), clientUnread: () => L("errors.microsoft.clientUnread"), stale: () => L("errors.microsoft.refreshFailed", { status: 200 }) },
  });
}

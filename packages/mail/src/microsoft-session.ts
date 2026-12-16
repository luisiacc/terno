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

/**
 * One refresh at Microsoft's token endpoint; the new refresh token it returns replaces the old one. `extra`: scopes
 * beyond mail's that the account was granted (plan 475: its calendar), asked in the same request (one resource, Graph).
 */
export function exchangeMicrosoftRefresh(options: OAuthRefreshOptions, extra: readonly string[] = []): Promise<OAuthRefreshExchange> {
  const scope = [...MICROSOFT_SCOPES, ...extra.filter((s) => !MICROSOFT_SCOPES.includes(s))].join(" ");
  return exchangeOAuthRefresh(options, {
    request: { endpoint: "microsoft-token", purpose: "refresh" },
    params: { scope },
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
    exchange: async ({ refreshToken, clientId, clientSecret, signal, generation, admission, run }) => {
      const refresh = (extra: readonly string[]) =>
        exchangeMicrosoftRefresh({ fetch: ctx.fetch, url: ep.token, clientId, clientSecret, refreshToken, signal, requests: ctx.requests, generation, admission, run }, extra);
      const extra = ctx.oauthScopes?.extra() ?? [];
      let exchange: OAuthRefreshExchange;
      try {
        exchange = await refresh(extra);
      } catch (error) {
        // plan 475: a refusal with the calendar's scopes asked says nothing yet of mail's: ask for mail's alone once (a
        // refused refresh rotates nothing, so the same refresh token is good for it). Refused again: mail's own refusal.
        if (!(error instanceof ProviderAuthError) || !extra.length) throw error;
        exchange = await refresh([]);
        ctx.oauthScopes?.granted(exchange.grantedScopes ?? MICROSOFT_SCOPES);
        return exchange;
      }
      if (exchange.grantedScopes) ctx.oauthScopes?.granted(exchange.grantedScopes);
      return exchange;
    },
    messages: { reconnect: () => L("errors.microsoft.reconnect"), clientUnread: () => L("errors.microsoft.clientUnread"), stale: () => L("errors.microsoft.refreshFailed", { status: 200 }) },
  });
}

// Plan 370: Gmail over its REST API on a stored refresh token, without Node: the desktop gives it nodemailer's MIME,
// the phone the portable builder.
import { L } from "@terno/i18n";
import { createOAuthSession } from "./oauth-session";
import { GMAIL_UNITS_PER_SECOND } from "./gmail-quota";
import { exchangeGmailRefresh } from "./gmail-refresh";
import { createGmailApiProvider, GOOGLE_ENDPOINTS, type GmailApiOptions, type GmailEndpoints } from "./gmail-api";
import type { MailProvider, ProviderContext } from "./types";

/** The API client with tokens refreshed from the stored refresh token (desktop and phone), and the host's MIME builder. */
export function createGmailRefreshProvider(ctx: ProviderContext, options: { endpoints?: Partial<GmailEndpoints>; unitsPerSecond?: number; buildRaw: GmailApiOptions["buildRaw"] }): MailProvider {
  const ep = { ...GOOGLE_ENDPOINTS, ...options.endpoints };
  // plan 259: the refresh-token session every OAuth provider shares; Google's exchange and words
  const session = createOAuthSession(ctx, {
    token: { endpoint: "oauth-token", purpose: "refresh" },
    exchange: ({ refreshToken, clientId, clientSecret, signal, generation, admission, run }) =>
      exchangeGmailRefresh({ fetch: ctx.fetch, url: ep.token, clientId, clientSecret, refreshToken, signal, google: ctx.requests, generation, admission, run }),
    messages: { reconnect: () => L("errors.gmail.reconnect"), clientUnread: () => L("errors.gmail.clientUnread"), stale: () => L("errors.gmail.refreshFailed", { status: 200 }) },
  });

  const provider = createGmailApiProvider(ctx, {
    endpoints: options.endpoints,
    // plan 62 fix: paced under Google's per-user quota rather than refused
    unitsPerSecond: options.unitsPerSecond ?? GMAIL_UNITS_PER_SECOND,
    tokens: { get: session.get, invalidate: session.invalidate },
    buildRaw: options.buildRaw,
  });
  // plan 475: the calendar borrows this session (Google's refresh grants every scope the account consented to)
  provider.authorization = { token: session.get, invalidate: session.invalidate };
  const close = provider.close.bind(provider);
  provider.close = async () => {
    session.close();
    await close();
  };
  return provider;
}

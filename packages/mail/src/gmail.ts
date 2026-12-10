// Google on the desktop: the sign-in received on the RFC 8252 loopback, and nodemailer's MIME for sends.
import { buildRaw } from "./compose";
import { createGmailRefreshProvider } from "./gmail-session";
import { connectGmailWith, type GmailSignInOptions } from "./gmail-sign-in";
import { loopbackReceiver } from "./oauth-loopback";
import type { GmailConnectResult, MailProvider, ProviderContext } from "./types";
import type { GmailEndpoints } from "./gmail-api";

export * from "./gmail-api";
export * from "./gmail-sign-in";
export * from "./gmail-session";
export { callbackPage } from "./oauth-page";

export interface ConnectOptions extends GmailSignInOptions {
  openExternal: (url: string) => Promise<void>;
}

/**
 * RFC 8252 flow: a one-shot HTTP listener on 127.0.0.1:<random>, PKCE S256 and
 * a random state. The redirect is accepted only with the matching state.
 */
export function connectGmail(options: ConnectOptions): Promise<GmailConnectResult> {
  return connectGmailWith(options, loopbackReceiver(options.openExternal));
}

/** Desktop: the API client with tokens refreshed from the stored refresh token, and nodemailer's MIME. */
export function createGmailProvider(ctx: ProviderContext, options: { endpoints?: Partial<GmailEndpoints>; unitsPerSecond?: number } = {}): MailProvider {
  return createGmailRefreshProvider(ctx, { ...options, buildRaw: (payload) => buildRaw(payload, { keepBcc: true }) });
}

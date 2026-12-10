// Plan 259 stage 1: signing in with Microsoft for Outlook over Microsoft Graph, on the desktop: the RFC 8252 loopback
// on http://localhost (the one loopback form whose port Microsoft ignores). Refresh tokens rotate on every use; the
// shared session persists each one by CAS before its access token is published (plan 32).
import { connectMicrosoftWith, type MicrosoftSignInOptions } from "./microsoft-sign-in";
import { loopbackReceiver } from "./oauth-loopback";
import type { MicrosoftConnectResult } from "./types";

export * from "./microsoft-session";
export * from "./microsoft-sign-in";

export function connectMicrosoft(options: MicrosoftSignInOptions & { openExternal: (url: string) => Promise<void> }): Promise<MicrosoftConnectResult> {
  return connectMicrosoftWith(options, loopbackReceiver(options.openExternal));
}

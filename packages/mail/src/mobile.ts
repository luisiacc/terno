// Plan 370: the providers a phone runs, in-process with the engine: the demo mailbox, Gmail over REST and Outlook over
// Graph on stored refresh tokens, sends built by the portable MIME builder, and sign-in through the host's code
// receiver (the system sign-in sheet). Nothing here reaches Node: no loopback, no nodemailer. Plan 387: IMAP and SMTP
// on the host's native mail socket, when it has one.
import { L, type Localized } from "@terno/i18n";
import { buildRawPortable } from "./compose-portable";
import { createDemoProvider } from "./demo";
import { beginGmailRenewal } from "./gmail-renewal";
import { revokeGoogleToken } from "./google-revoke";
import type { GmailEndpoints } from "./gmail-api";
import { createGmailRefreshProvider } from "./gmail-session";
import { connectGmailWith } from "./gmail-sign-in";
import { createGraphProvider } from "./graph-api";
import { createImapProvider, verifyImapAccount } from "./imap";
import { phoneImapRuntime } from "./imap-runtime-phone";
import type { MailSocketApi } from "./mail-socket";
import type { MicrosoftEndpoints } from "./microsoft-session";
import { connectMicrosoftWith } from "./microsoft-sign-in";
import type { OpenCodeReceiver } from "./oauth-receiver";
import { ProviderError, type ProviderRegistry } from "./types";

export type { CodeAuthorization, CodeReceiver, OpenCodeReceiver, ReceivedCode } from "./oauth-receiver";
export { readRedirect } from "./oauth-receiver";
export { signInEnded } from "./oauth-flow";
export { ProviderError } from "./types";
export type { MailSocket, MailSocketApi, MailSocketInfo, MailSocketReader, MailSocketWriter } from "./mail-socket";

export interface MobileRegistryOptions {
  /** the host's sign-in sheet on its registered redirect */
  receiver: OpenCodeReceiver;
  gmail?: { endpoints?: Partial<GmailEndpoints>; unitsPerSecond?: number };
  microsoft?: { endpoints?: Partial<MicrosoftEndpoints>; requestsPerSecond?: number };
  /** plan 387: the host's TLS sockets for IMAP and SMTP (none: IMAP accounts say they aren't on this phone yet) */
  mailSockets?: MailSocketApi;
  /** tests only: a fixture's plaintext or self-signed server */
  imap?: { allowInsecure?: boolean };
}

const providerError = (text: Localized) => Object.assign(new ProviderError(text.message, false), { i18n: text });
const imapNotYet = () => providerError(L("mobile.provider.imapNotYet"));

export function mobileRegistry(options: MobileRegistryOptions): ProviderRegistry {
  const runtime = options.mailSockets && phoneImapRuntime(options.mailSockets);
  const allowInsecure = options.imap?.allowInsecure;
  return {
    ...(runtime && { smtp: runtime.smtp.send }),
    create(ctx) {
      if (ctx.config.demo) return createDemoProvider(ctx);
      switch (ctx.account.kind) {
      case "gmail": return createGmailRefreshProvider(ctx, { ...options.gmail, buildRaw: (payload) => buildRawPortable(payload) });
      case "outlook": return createGraphProvider(ctx, { ...options.microsoft, buildRaw: (payload) => buildRawPortable(payload) });
      default: {
        if (runtime) return createImapProvider(ctx, { runtime, allowInsecure });
        const refuse = async (): Promise<never> => { throw imapNotYet(); };
        return { verify: refuse, sync: refuse, execute: refuse, async close() {} };
      }
      }
    },
    async verifyImap(config, password) {
      if (!runtime) throw imapNotYet();
      await verifyImapAccount(config, password, { runtime, allowInsecure });
    },
    connectGmail: (o) => connectGmailWith({ ...o, endpoints: options.gmail?.endpoints }, options.receiver),
    connectMicrosoft: (o) => connectMicrosoftWith({ ...o, endpoints: options.microsoft?.endpoints }, options.receiver),
    // an existing account's sign-in that Google answered without a new refresh token proves the stored grant (Astra #3)
    beginGmailRenewal: (o) => beginGmailRenewal({ ...o, endpoints: options.gmail?.endpoints }),
    // plan 125: a removed account's grant is withdrawn; a synthetic Google (endpoints moved) never reaches the real one (Astra #4)
    ...(!options.gmail?.endpoints && { revokeGoogle: revokeGoogleToken }),
  };
}

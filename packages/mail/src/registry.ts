import { createDemoProvider } from "./demo";
import { beginGmailRenewal } from "./gmail-renewal";
import { createGmailProvider, connectGmail } from "./gmail";
import { revokeGoogleToken } from "./google-revoke";
import { createImapProvider, verifyImapAccount, type ImapProviderOptions } from "./imap";
import { nodeImapRuntime } from "./imap-runtime-node";
import { connectMicrosoft, type MicrosoftEndpoints } from "./microsoft";
import { createGraphProvider } from "./graph-api";
import { buildRaw } from "./compose";
import { sendViaSmtp } from "./smtp";
import { unhandled } from "@terno/core";
import type { ImapAccountConfig, ProviderRegistry, SendPayload } from "./types";

export interface RegistryOptions {
  imap?: Omit<ImapProviderOptions, "runtime">;
  /** tests only: the demo provider sends through the real SMTP path to 127.0.0.1 on this port */
  demoSmtpPort?: number;
  /** unitsPerSecond: Gmail quota units a second (default Google's per-user limit; synthetic servers lift it) */
  gmail?: { endpoints?: Partial<import("./gmail").GmailEndpoints>; unitsPerSecond?: number };
  /** plan 259: a synthetic Microsoft (sign-in, token and Graph moved); requestsPerSecond: Graph's pace (synthetic servers lift it) */
  microsoft?: { endpoints?: Partial<MicrosoftEndpoints>; requestsPerSecond?: number };
}

/** The demo provider, except that a send is built and sent over SMTP to a local test server (the packaged smoke). */
function demoOverSmtp(ctx: Parameters<typeof createDemoProvider>[0], port: number) {
  const demo = createDemoProvider(ctx);
  return {
    ...demo,
    async execute(op: Parameters<typeof demo.execute>[0]) {
      if (op.kind !== "send") return demo.execute(op);
      await sendViaSmtp({ host: "127.0.0.1", port, secure: false, user: "smoke", password: "smoke", allowInsecure: true }, op.payload as SendPayload);
      return { providerMsgId: `smtp-${op.id}` };
    },
  };
}

/**
 * Production registry: real providers per account kind; accounts created by
 * the demo seed (config.demo) use the offline demo provider.
 */
export function createRegistry(options: RegistryOptions = {}): ProviderRegistry {
  return {
    smtp: nodeImapRuntime.smtp.send,
    create(ctx) {
      if (ctx.config.demo) return options.demoSmtpPort ? demoOverSmtp(ctx, options.demoSmtpPort) : createDemoProvider(ctx);
      const kind = ctx.account.kind;
      switch (kind) {
      case "gmail": return createGmailProvider(ctx, options.gmail);
      // plan 259: Outlook over Microsoft Graph; a send's MIME is nodemailer's, its Bcc kept (Graph reads the headers)
      case "outlook": return createGraphProvider(ctx, { ...options.microsoft, buildRaw: (payload) => buildRaw(payload, { keepBcc: true }) });
      case "imap": return createImapProvider(ctx, { ...options.imap, runtime: nodeImapRuntime });
      default: return unhandled(kind);
      }
    },
    verifyImap: (config: ImapAccountConfig, password: string) => verifyImapAccount(config, password, { runtime: nodeImapRuntime, allowInsecure: options.imap?.allowInsecure }),
    connectGmail: (o) => connectGmail({ ...o, endpoints: options.gmail?.endpoints }),
    connectMicrosoft: (o) => connectMicrosoft({ ...o, endpoints: options.microsoft?.endpoints }),
    beginGmailRenewal: (o) => beginGmailRenewal({ ...o, endpoints: options.gmail?.endpoints }),
    // plan 125: a synthetic Google (endpoints moved) has no grant to withdraw, and must never reach the real one
    ...(!options.gmail?.endpoints && { revokeGoogle: revokeGoogleToken }),
  };
}

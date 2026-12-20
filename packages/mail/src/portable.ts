/** Providers and helpers without Node (no IMAP/SMTP sockets, no loopback OAuth server): what the web bundles. */
export * from "./types";
export * from "./net-errors";
export * from "./demo";
export * from "./join-memory";
export * from "./mime";
export { htmlToText } from "./visible-mail-text";
export * from "./compose-portable";
export * from "./gmail-api";
export * from "./gmail-web";
export * from "./google-revoke";
export * from "./microsoft-scopes";
export { isSignInEnded, oauthToken, OAUTH_TOKEN_MAX, signInEnded } from "./oauth-flow";
export * from "./incoming";
export type { IncomingProcessor, IncomingProcessorOptions, IncomingProcessingInput, IncomingProcessingResult, IncomingProcessingLimits, IncomingProcessingFailureCode, IncomingGmailMetadata } from "./incoming-processing";
export * from "./provider-http";
export * from "./gmail-quota";
export * from "./mbox";
export { submitSmtp } from "./smtp-send";

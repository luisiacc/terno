import { requireOptionalNativeModule } from "expo";

/**
 * Plan 387: the mail socket module (ios/TernoSocketModule.swift, android/…/TernoSocketModule.kt). Null in a build from
 * before it: the phone then has no IMAP (`MOBILE_HOST.imap` reads this). Plan 445: website icons' connections too.
 */
export interface TernoSocketNative {
  /** connects; with `secure`, TLS verified (trust and host name) before it resolves */
  open(host: string, port: number, secure: boolean): Promise<{ id: number; tls?: { authorized: boolean } }>;
  /** the next bytes (at most 64 KB), read only now; null at the end */
  read(id: number): Promise<Uint8Array | null>;
  write(id: number, data: Uint8Array): Promise<void>;
  /** STARTTLS: TLS on the open connection, verified before it resolves */
  startTls(id: number): Promise<{ tls: { authorized: boolean } }>;
  close(id: number): void;
  /** plan 445: every address a name resolves to (both families, canonical text); absent in a build from before it */
  resolve?(host: string): Promise<string[]>;
  /**
   * plan 445: TLS to a numeric address (a name is refused), SNI and the certificate checked for `serverName`, verified
   * before it resolves, given up after `timeoutMs`; the id reads, writes and closes as `open`'s. Absent before plan 445.
   */
  openPinned?(address: string, port: number, serverName: string, timeoutMs: number): Promise<{ id: number; tls: { authorized: boolean } }>;
}

export const ternoSocket = requireOptionalNativeModule<TernoSocketNative>("TernoSocket");

import { requireOptionalNativeModule } from "expo";

/**
 * Plan 387: the mail socket module (ios/TernoSocketModule.swift, android/…/TernoSocketModule.kt). Null in a build from
 * before it: the phone then has no IMAP (`MOBILE_HOST.imap` reads this).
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
}

export const ternoSocket = requireOptionalNativeModule<TernoSocketNative>("TernoSocket");

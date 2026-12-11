/**
 * Plan 387: the one socket mail protocols run over where there is no node:net: a TCP connection, TLS from the start or
 * after STARTTLS, its bytes as a reader and a writer. The phone's native module (Network.framework on iOS, SSLSocket on
 * Android) is one; tests bridge it to an in-memory server. It has imapflow's `StreamsTransportApi` shape, so IMAP runs
 * on it through imapflow's own `createStreamsTransport`, and the portable SMTP client reads the same streams.
 */

export interface MailSocketReader {
  read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>;
  releaseLock(): void;
}

export interface MailSocketWriter {
  write(chunk: Uint8Array): Promise<void>;
  releaseLock(): void;
}

/** where to connect: TLS from the first byte (`secure`) or cleartext until `upgrade` */
export interface MailSocketOptions {
  host: string;
  port: number;
  secure: boolean;
  /** the TLS server name, when it isn't the host */
  servername?: string | undefined;
}

/** what an open connection is: its streams, and what TLS it has (the system verified the certificate, or it failed) */
export interface MailSocketInfo {
  readable: { getReader(): MailSocketReader };
  writable: { getWriter(): MailSocketWriter };
  remoteAddress?: string | undefined;
  tls?: { authorized: boolean; version?: string | undefined; name?: string | undefined } | undefined;
}

/**
 * A connection. `opened` rejects with an error whose `code` is a Node errno (ECONNREFUSED, ENOTFOUND, ETIMEDOUT …) or a
 * TLS failure's, so `isNetworkError` reads it as it reads the desktop's.
 */
export interface MailSocket {
  opened: Promise<MailSocketInfo>;
  closed?: Promise<unknown> | undefined;
  close(): unknown;
}

export interface MailSocketApi {
  open(options: MailSocketOptions): MailSocket;
  /** TLS on an open cleartext connection after STARTTLS; the old socket stays open under it */
  upgrade?(socket: MailSocket, options: { host: string; port: number; servername?: string | undefined }): MailSocket;
}

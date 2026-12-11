// Plan 387: SMTP submission over the mail socket (mail-socket.ts), for the phone and the desktop alike: one client, one
// set of rules. Greeting, EHLO (HELO when EHLO is refused and TLS isn't required), STARTTLS unless TLS from the start
// (required: a server that refuses it gets no password), EHLO again, AUTH PLAIN, LOGIN or CRAM-MD5 (the first the server
// offers, in that order, as nodemailer picks), the envelope (pipelined when the server offers PIPELINING), DATA with
// dot-stuffing, then QUIT. Failures keep nodemailer's shape (`code` ECONNECTION, ESOCKET with the socket's own code as
// `originalCode`, ETIMEDOUT, ETLS, EAUTH, EENVELOPE, EMESSAGE, EPROTOCOL; `responseCode`; `command`), so
// classifySmtpError reads them as it always has. Acceptance is the 250 after the message's final dot, before QUIT.
import { hmac } from "@noble/hashes/hmac.js";
import { md5 } from "@noble/hashes/legacy.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { MailSocket, MailSocketApi, MailSocketInfo, MailSocketReader, MailSocketWriter } from "./mail-socket";

export interface SmtpTimeouts {
  /** TCP and TLS, until the socket is open */
  connectMs: number;
  /** the server's 220 */
  greetingMs: number;
  /** any later reply */
  socketMs: number;
}

/** nodemailer's, which the desktop has always used */
export const SMTP_TIMEOUTS: SmtpTimeouts = { connectMs: 20_000, greetingMs: 15_000, socketMs: 60_000 };

export interface SmtpClientOptions {
  sockets: MailSocketApi;
  host: string;
  port: number;
  /** TLS from the first byte; otherwise STARTTLS, required unless allowInsecure */
  secure: boolean;
  user: string;
  password: string;
  /** tests and local bridges only (never on the phone): a cleartext port stays cleartext */
  allowInsecure?: boolean | undefined;
  timeouts?: Partial<SmtpTimeouts> | undefined;
  /** the EHLO name: an address literal that says nothing about the device (nodemailer sent the Mac's host name) */
  name?: string | undefined;
}

export interface SmtpEnvelope {
  from: string;
  to: string[];
}

export interface SmtpSubmission {
  accepted: string[];
  rejected: string[];
  rejectedErrors: SmtpError[];
  /** the final reply, e.g. "250 2.0.0 Ok: queued as …" */
  response: string;
}

export type SmtpErrorCode = "ECONNECTION" | "ESOCKET" | "ETIMEDOUT" | "ETLS" | "EAUTH" | "EENVELOPE" | "EMESSAGE" | "EPROTOCOL";

export interface SmtpError extends Error {
  code: SmtpErrorCode;
  originalCode?: string;
  response?: string;
  responseCode?: number;
  command?: string;
  recipient?: string;
  rejected?: string[];
  rejectedErrors?: SmtpError[];
}

/** one reply, at most this long (a server that never ends one is broken, not slow) */
const MAX_REPLY = 1024 * 1024;
/** DATA goes out in pieces this big */
const WRITE_CHUNK = 64 * 1024;
const AUTH_ORDER = ["PLAIN", "LOGIN", "CRAM-MD5"] as const;
type AuthMechanism = (typeof AUTH_ORDER)[number];

export function smtpError(message: string, code: SmtpErrorCode, response?: string | null, command?: string, cause?: unknown): SmtpError {
  const error = new Error(response ? `${message}: ${response}` : message) as SmtpError;
  error.code = code;
  if (cause && typeof cause === "object") {
    const underneath = (cause as { code?: unknown }).code;
    if (typeof underneath === "string" && underneath !== code) error.originalCode = underneath;
    (error as { cause?: unknown }).cause = cause;
  }
  if (response) {
    error.response = response;
    const responseCode = Number(/^\d{3}/.exec(response)?.[0]);
    if (responseCode) error.responseCode = responseCode;
  }
  if (command) error.command = command;
  return error;
}

const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const isIp = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");

interface Extensions {
  pipelining: boolean;
  eightBit: boolean;
  smtpUtf8: boolean;
  /** SIZE offered; its limit (0: none said) */
  size: number | null;
  auth: AuthMechanism[];
}

function parseEhlo(reply: string): Extensions {
  const lines = reply.split(/\r?\n/).slice(1).map((line) => line.slice(4).trim().toUpperCase());
  const has = (word: string) => lines.some((line) => line === word || line.startsWith(`${word} `) || line.startsWith(`${word}=`));
  const authLine = lines.filter((line) => /^AUTH[ =]/.test(line)).map((line) => line.slice(5)).join(" ").split(/[\s=]+/);
  const sizeLine = lines.find((line) => /^SIZE\b/.test(line));
  return {
    pipelining: has("PIPELINING"),
    eightBit: has("8BITMIME"),
    smtpUtf8: has("SMTPUTF8"),
    size: sizeLine === undefined ? null : Number(/\d+/.exec(sizeLine)?.[0] ?? 0),
    auth: AUTH_ORDER.filter((m) => authLine.includes(m)),
  };
}

/** a line starting with "." gets another (RFC 5321 §4.5.2); the bytes are CRLF-canonical (checkSmtpWire) */
export function* dotStuffed(raw: Uint8Array, chunk = WRITE_CHUNK): Generator<Uint8Array> {
  let start = 0;
  let lineStart = true;
  for (let i = 0; i < raw.length; i++) {
    if (lineStart && raw[i] === 0x2e) {
      // the line's dot goes twice: what's before it, then the dot again (the original follows with the rest)
      if (i > start) yield raw.subarray(start, i);
      yield DOT;
      start = i;
    }
    lineStart = raw[i] === 0x0a;
    if (i - start + 1 >= chunk) {
      yield raw.subarray(start, i + 1);
      start = i + 1;
    }
  }
  if (start < raw.length) yield raw.subarray(start);
}
const DOT = new Uint8Array([0x2e]);

/**
 * One SMTP session. `connect` greets, secures and signs in; `submit` sends one message; `quit` ends politely. Every
 * read has its deadline, and a missed one closes the socket (ETIMEDOUT).
 */
export class SmtpSession {
  private socket: MailSocket | null = null;
  private reader: MailSocketReader | null = null;
  private writer: MailSocketWriter | null = null;
  private buffered = new Uint8Array(0);
  private extensions: Extensions = { pipelining: false, eightBit: false, smtpUtf8: false, size: null, auth: [] };
  private readonly timeouts: SmtpTimeouts;
  private closed = false;
  /** the server answered DATA with 354: from here a lost connection may have delivered the message */
  dataStarted = false;
  /** AUTH's answer: 235, or the refusal's code (plan 293's login log) */
  authAnswer: number | null = null;
  tls: MailSocketInfo["tls"] = undefined;

  constructor(private readonly options: SmtpClientOptions) {
    this.timeouts = { ...SMTP_TIMEOUTS, ...options.timeouts };
  }

  private get name() {
    return this.options.name ?? "[127.0.0.1]";
  }

  async connect(): Promise<void> {
    const { host, port, secure, sockets } = this.options;
    const servername = isIp(host) ? undefined : host;
    await this.attach(sockets.open({ host, port, secure, servername }), "CONN");
    const greeting = await this.reply(this.timeouts.greetingMs);
    if (!greeting.startsWith("220")) throw this.fail(smtpError("Invalid greeting", "EPROTOCOL", greeting, "CONN"));
    const requireTls = !secure && !this.options.allowInsecure;
    let ehlo = await this.command(`EHLO ${this.name}`);
    if (ehlo.startsWith("421")) throw this.fail(smtpError("Server terminates connection", "ECONNECTION", ehlo, "EHLO"));
    if (!ehlo.startsWith("2")) {
      if (requireTls) throw this.fail(smtpError("EHLO failed but HELO does not support required STARTTLS", "ECONNECTION", ehlo, "EHLO"));
      const helo = await this.command(`HELO ${this.name}`);
      if (!helo.startsWith("2")) throw this.fail(smtpError("Invalid HELO", "EPROTOCOL", helo, "HELO"));
      ehlo = "";
    }
    if (requireTls) {
      // asked whether or not it was offered: a stripped advertisement must not send the password in clear
      const answer = await this.command("STARTTLS");
      if (!answer.startsWith("220")) throw this.fail(smtpError("Error upgrading connection with STARTTLS", "ETLS", answer, "STARTTLS"));
      if (!sockets.upgrade) throw this.fail(smtpError("This socket can't start TLS", "ETLS", null, "STARTTLS"));
      if (this.buffered.length) throw this.fail(smtpError("Unexpected data before TLS", "EPROTOCOL", null, "STARTTLS"));
      const plain = this.socket!;
      this.release();
      await this.attach(sockets.upgrade(plain, { host, port, servername }), "STARTTLS");
      // what was offered in clear means nothing now (RFC 3207 §4.2)
      ehlo = await this.command(`EHLO ${this.name}`);
      if (!ehlo.startsWith("2")) throw this.fail(smtpError("Invalid EHLO", "EPROTOCOL", ehlo, "EHLO"));
    }
    this.extensions = parseEhlo(ehlo);
    await this.authenticate();
  }

  /** opens the socket's streams; TLS that isn't verified (trust and name) fails unless explicitly insecure */
  private async attach(socket: MailSocket, command: string): Promise<void> {
    this.socket = socket;
    let info: MailSocketInfo;
    try {
      info = await this.deadline(socket.opened, this.timeouts.connectMs, command);
    } catch (error) {
      throw this.fail((error as SmtpError)?.code === "ETIMEDOUT" ? error : smtpError(error instanceof Error ? error.message : String(error), "ESOCKET", null, command, error));
    }
    const wantTls = command === "STARTTLS" || this.options.secure;
    if (wantTls && !this.options.allowInsecure && !info.tls?.authorized) {
      throw this.fail(smtpError("The server's certificate wasn't verified", "ESOCKET", null, command, { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" }));
    }
    this.tls = info.tls;
    this.reader = info.readable.getReader();
    this.writer = info.writable.getWriter();
  }

  private release() {
    try { this.reader?.releaseLock(); } catch { /* already released */ }
    try { this.writer?.releaseLock(); } catch { /* already released */ }
    this.reader = null;
    this.writer = null;
  }

  private async authenticate(): Promise<void> {
    const { user, password } = this.options;
    const mechanism: AuthMechanism = this.extensions.auth[0] ?? "PLAIN";
    const command = `AUTH ${mechanism}`;
    const refused = (reply: string) => {
      const code = Number(reply.slice(0, 3));
      if (this.authAnswer === null && code) this.authAnswer = code;
      return this.fail(smtpError("Invalid login", "EAUTH", reply, command));
    };
    let reply: string;
    if (mechanism === "PLAIN") {
      reply = await this.command(`AUTH PLAIN ${toBase64(utf8ToBytes(`\u0000${user}\u0000${password}`))}`, command);
    } else if (mechanism === "LOGIN") {
      reply = await this.command("AUTH LOGIN");
      if (!reply.startsWith("334")) throw refused(reply);
      reply = await this.command(toBase64(utf8ToBytes(user)), command);
      if (!reply.startsWith("334")) throw refused(reply);
      reply = await this.command(toBase64(utf8ToBytes(password)), command);
    } else {
      reply = await this.command("AUTH CRAM-MD5");
      const challenge = /^334 (.*)$/.exec(reply.trim());
      if (!challenge) throw refused(reply);
      const digest = bytesToHex(hmac(md5, utf8ToBytes(password), fromBase64(challenge[1]!.trim())));
      reply = await this.command(toBase64(utf8ToBytes(`${user} ${digest}`)), command);
    }
    if (!reply.startsWith("235")) throw refused(reply);
    this.authAnswer = 235;
  }

  /**
   * Sends one message: the envelope, DATA, the dot-stuffed bytes, and the final reply. `accepted` runs at the 250 that
   * follows the final dot, before anything else can fail.
   */
  async submit(envelope: SmtpEnvelope, raw: Uint8Array, accepted?: () => void): Promise<SmtpSubmission> {
    if (!envelope.to.length) throw smtpError("No recipients defined", "EENVELOPE", null, "API");
    if (/[\r\n<>]/.test(envelope.from)) throw smtpError(`Invalid sender ${JSON.stringify(envelope.from)}`, "EENVELOPE", null, "API");
    for (const to of envelope.to) if (!to || /[\r\n<>]/.test(to)) throw smtpError(`Invalid recipient ${JSON.stringify(to)}`, "EENVELOPE", null, "API");
    const ext = this.extensions;
    if (ext.size && raw.byteLength > ext.size) throw this.fail(smtpError(`Message size larger than allowed ${ext.size}`, "EMESSAGE", null, "MAIL FROM"));
    const international = [envelope.from, ...envelope.to].some((a) => /[\u0080-\uffff]/.test(a));
    const args = [
      ...(international && ext.smtpUtf8 ? ["SMTPUTF8"] : []),
      ...(ext.eightBit && raw.some((b) => b >= 0x80) ? ["BODY=8BITMIME"] : []),
      ...(ext.size !== null ? [`SIZE=${raw.byteLength}`] : []),
    ];
    const mailFrom = `MAIL FROM:<${envelope.from}>${args.length ? ` ${args.join(" ")}` : ""}`;
    const result: SmtpSubmission = { accepted: [], rejected: [], rejectedErrors: [], response: "" };
    let mailError: SmtpError | null = null;
    const onRcpt = (to: string, reply: string) => {
      if (reply.startsWith("2")) return void result.accepted.push(to);
      const error = smtpError("Recipient command failed", "EENVELOPE", reply, "RCPT TO");
      error.recipient = to;
      result.rejected.push(to);
      result.rejectedErrors.push(error);
    };
    const envelopeError = (last: string): SmtpError | null => {
      if (mailError) return mailError;
      if (result.accepted.length) return null;
      // a temporary refusal wins: the last reply alone would make a deferred message permanent
      const deferred = result.rejectedErrors.find((e) => e.responseCode && e.responseCode < 500);
      const reply = deferred?.response ?? result.rejectedErrors.at(-1)?.response ?? last;
      const error = smtpError("Can't send mail - all recipients were rejected", "EENVELOPE", reply, "RCPT TO");
      error.rejected = result.rejected;
      error.rejectedErrors = result.rejectedErrors;
      return error;
    };
    let data: string;
    if (ext.pipelining) {
      // RFC 2920: the envelope and DATA in one write; the replies come back in order
      await this.write(utf8ToBytes([mailFrom, ...envelope.to.map((to) => `RCPT TO:<${to}>`), "DATA", ""].join("\r\n")));
      const mail = await this.reply();
      if (!mail.startsWith("2")) mailError = smtpError("Mail command failed", "EENVELOPE", mail, "MAIL FROM");
      for (const to of envelope.to) onRcpt(to, await this.reply());
      data = await this.reply();
      const failed = envelopeError(data);
      if (failed) {
        if (data.startsWith("3")) {
          // DATA was taken with nobody to deliver to: never trust it with the message; end it empty, or drop it
          if (mailError) this.close();
          else {
            await this.write(utf8ToBytes(".\r\n"));
            await this.reply().catch(() => "");
          }
        }
        throw failed;
      }
    } else {
      const mail = await this.command(mailFrom, "MAIL FROM");
      if (!mail.startsWith("2")) throw smtpError("Mail command failed", "EENVELOPE", mail, "MAIL FROM");
      let last = mail;
      for (const to of envelope.to) onRcpt(to, (last = await this.command(`RCPT TO:<${to}>`, "RCPT TO")));
      const failed = envelopeError(last);
      if (failed) throw failed;
      data = await this.command("DATA");
    }
    // some servers answer DATA with 250 (emailjs#24), as nodemailer allows
    if (!/^[23]/.test(data)) throw smtpError("Data command failed", "EENVELOPE", data, "DATA");
    this.dataStarted = true;
    for (const piece of dotStuffed(raw)) await this.write(piece);
    await this.write(raw.length && raw[raw.length - 1] === 0x0a ? utf8ToBytes(".\r\n") : utf8ToBytes("\r\n.\r\n"));
    const final = await this.reply(undefined, "DATA");
    if (!final.startsWith("2")) throw smtpError("Message failed", "EMESSAGE", final, "DATA");
    result.response = final;
    accepted?.();
    return result;
  }

  /** QUIT, waiting briefly for its answer; the session ends either way */
  async quit(): Promise<void> {
    if (this.closed) return;
    try {
      await this.write(utf8ToBytes("QUIT\r\n"));
      await this.reply(Math.min(this.timeouts.socketMs, 5000)).catch(() => "");
    } catch {
      // nothing of it matters once the message is in or the session failed
    } finally {
      this.close();
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.release();
    try { void Promise.resolve(this.socket?.close()).catch(() => {}); } catch { /* already gone */ }
  }

  private fail(error: unknown): unknown {
    this.close();
    return error;
  }

  private async command(line: string, command = line.split(" ")[0]!): Promise<string> {
    await this.write(utf8ToBytes(`${line}\r\n`), command);
    return this.reply(undefined, command);
  }

  private async write(bytes: Uint8Array, command = "CONN"): Promise<void> {
    if (this.closed || !this.writer) throw smtpError("Connection closed", "ECONNECTION", null, command);
    try {
      await this.writer.write(bytes);
    } catch (error) {
      throw this.fail(smtpError(error instanceof Error ? error.message : String(error), "ESOCKET", null, command, error));
    }
  }

  /** one reply, all its lines ("250-…" until "250 …") */
  private async reply(timeoutMs = this.timeouts.socketMs, command = "CONN"): Promise<string> {
    const lines: string[] = [];
    let size = 0;
    for (;;) {
      const line = await this.line(timeoutMs, command);
      size += line.length;
      if (size > MAX_REPLY) throw this.fail(smtpError("Server response exceeds maximum allowed size", "EPROTOCOL", null, command));
      lines.push(line);
      if (!/^\d{3}-/.test(line)) return lines.join("\n");
    }
  }

  private async line(timeoutMs: number, command: string): Promise<string> {
    for (;;) {
      const end = indexOfCrlf(this.buffered);
      if (end >= 0) {
        const line = new TextDecoder().decode(this.buffered.subarray(0, end));
        this.buffered = this.buffered.slice(end + 2);
        return line;
      }
      if (this.buffered.length > MAX_REPLY) throw this.fail(smtpError("Server response exceeds maximum allowed size", "EPROTOCOL", null, command));
      if (this.closed || !this.reader) throw smtpError("Connection closed", "ECONNECTION", null, command);
      let chunk: { done: boolean; value?: Uint8Array | undefined };
      try {
        chunk = await this.deadline(this.reader.read(), timeoutMs, command);
      } catch (error) {
        throw this.fail((error as SmtpError)?.code === "ETIMEDOUT" ? error : smtpError(error instanceof Error ? error.message : String(error), "ESOCKET", null, command, error));
      }
      if (chunk.done || !chunk.value) {
        const rest = this.buffered.length ? new TextDecoder().decode(this.buffered).trim() : null;
        throw this.fail(smtpError("Connection closed unexpectedly", "ECONNECTION", rest, command));
      }
      const next = new Uint8Array(this.buffered.length + chunk.value.length);
      next.set(this.buffered);
      next.set(chunk.value, this.buffered.length);
      this.buffered = next;
    }
  }

  private deadline<T>(promise: Promise<T>, ms: number, command: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(smtpError("Timeout", "ETIMEDOUT", null, command)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }
}

function indexOfCrlf(bytes: Uint8Array): number {
  for (let i = 0; i + 1 < bytes.length; i++) if (bytes[i] === 0x0d && bytes[i + 1] === 0x0a) return i;
  return -1;
}

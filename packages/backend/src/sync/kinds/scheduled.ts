import { fromBase64Url, toBase64Url } from "@terno/cloud-protocol";
import { MESSAGE_ID_RE, type SendThreading } from "@terno/store";
import { InvalidRecord, type KindAdapter, type RemoteChange } from "../kinds";
import { parseJson } from "./settings";

/**
 * Plan 371 §1: a scheduled send kept by every device that holds its mail account. The device that scheduled it writes a
 * `sched` record (keyed by the send's id, under the account's `holds`): its revision and time, the Message-ID minted when
 * it was scheduled, the threading worked out there (local ids never cross devices) and what the Scheduled list shows.
 * The message itself (the body and the files, at most SHARED_SEND_BYTES_MAX as JSON) goes as `schedPart` records keyed
 * `<sendId>.<body>.<i>`, `body` naming the content, so a new time sends no part again; the `sched` record lists each
 * part's SHA-256, and a device claims only once every part is here and matches (revision 6). Every record expires a day
 * after the send's time; once it's sent, given back or cancelled, its records are tombstoned. Ungated: no seeding and no
 * first join (a send is published when it's scheduled, never merged).
 */

export const SCHED_KIND = "sched";
/**
 * Plan 435: a send that goes only if nobody replies, under a kind of its own: a build from before doesn't know it, so it
 * never holds or claims one (it would send it whatever came in). The same value as `sched`'s, with `unless`.
 */
export const SCHED_IF_KIND = "schedIf";
/** plan 435: the kind a send's record is written under */
export const schedKindOf = (v: Pick<SchedValue, "unless">): string => (v.unless === undefined ? SCHED_KIND : SCHED_IF_KIND);
export const SCHED_PART_KIND = "schedPart";
/** the whole message as JSON, files included (base64): over this it sends from the device that scheduled it alone */
export const SHARED_SEND_BYTES_MAX = 4 * 1024 * 1024;
/** a part's base64url characters: 64 KB of bytes, well inside a record's 128 KB */
export const SCHED_PART_CHARS = 87_384;
const PARTS_MAX = Math.ceil(Math.ceil((SHARED_SEND_BYTES_MAX * 4) / 3) / SCHED_PART_CHARS);
const DAY = 86_400_000;
/** a tombstone's life on the server */
export const SCHED_TTL_MS = 2 * DAY;

const SEND_ID_RE = /^[A-Za-z0-9_-]{22}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const BODY_RE = /^[0-9a-f]{16}$/;
const MODES = ["new", "reply", "replyAll", "forward"] as const;

export type SendMode = (typeof MODES)[number];
type Address = { name: string; email: string };

/** the `sched` record's value */
export interface SchedValue {
  revision: number;
  sendAt: number;
  /** when this revision was written, on the writer's clock (its expiry counts from here) */
  at: number;
  /** the install that scheduled it: its own copy, the others' to claim */
  from: string;
  messageId: string;
  threading: SendThreading;
  /** what the Scheduled list shows */
  to: Address[];
  subject: string;
  mode: SendMode;
  /** the content's name: its parts are `<sendId>.<body>.<i>` */
  body: string;
  /** each part's SHA-256 (hex), in order */
  parts: string[];
  /** the message's bytes */
  size: number;
  /** until when the server keeps its parts, on the writer's clock: a later time sends them again (Astra's review 13) */
  kept?: number;
  /**
   * plan 435: it goes only if nobody replies: a reply is mail in its conversation (found by `threading`'s Message-IDs)
   * dated after this; absent: unconditional
   */
  unless?: number;
  /**
   * plan 435: the Message-ID of the message it answers, where to look for the reply (the outgoing threading leaves it out
   * when the subject was changed: Codex code review round 2 #4)
   */
  unlessRef?: string;
}

/** a `schedPart` record's value: its characters, and how long the server keeps it */
export interface SchedPartValue {
  d: string;
  x: number;
}

/** the message a shared send carries (files as base64, the store's own chunks joined) */
export interface SharedMessage {
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  attachments: { filename: string; mime: string; contentId?: string | null; data: string }[];
}

export const newSendId = (): string => toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
export const isSendId = (id: string): boolean => SEND_ID_RE.test(id);
export const partKey = (sendId: string, body: string, i: number): string => `${sendId}.${body}.${i}`;
/** how long the server keeps a send's records: a day past its time */
export const schedTtl = (sendAt: number, at: number): number => Math.max(DAY, sendAt + DAY - at);

const isAddress = (a: unknown): a is Address => !!a && typeof a === "object" && typeof (a as Address).name === "string" && typeof (a as Address).email === "string";
const isInt = (n: unknown, min = 0): n is number => Number.isSafeInteger(n) && (n as number) >= min;

export function readSched(value: unknown): SchedValue | null {
  const v = (typeof value === "string" ? parseJson(value) : value) as Partial<SchedValue> | null;
  if (!v || typeof v !== "object") return null;
  const t = v.threading as Partial<SendThreading> | undefined;
  const threadingOk = !!t && (t.inReplyTo === null || typeof t.inReplyTo === "string") && Array.isArray(t.references) && t.references.length <= 1_000 && t.references.every((r) => typeof r === "string") && (t.providerThreadId === null || typeof t.providerThreadId === "string");
  const ok =
    isInt(v.revision, 1) && isInt(v.sendAt) && isInt(v.at) && typeof v.from === "string" && typeof v.messageId === "string" && MESSAGE_ID_RE.test(v.messageId) && threadingOk &&
    Array.isArray(v.to) && v.to.every(isAddress) && typeof v.subject === "string" && (MODES as readonly string[]).includes(v.mode as string) && typeof v.body === "string" && BODY_RE.test(v.body) &&
    Array.isArray(v.parts) && v.parts.length >= 1 && v.parts.length <= PARTS_MAX && v.parts.every((h) => typeof h === "string" && HEX64.test(h)) && isInt(v.size) && v.size <= SHARED_SEND_BYTES_MAX &&
    (v.kept === undefined || isInt(v.kept)) && (v.unless === undefined || isInt(v.unless)) && (v.unlessRef === undefined || (typeof v.unlessRef === "string" && v.unlessRef.length > 0 && v.unlessRef.length <= 998));
  return ok ? (v as SchedValue) : null;
}

export function readPart(value: unknown): SchedPartValue | null {
  const v = (typeof value === "string" ? parseJson(value) : value) as Partial<SchedPartValue> | null;
  return v && typeof v === "object" && typeof v.d === "string" && v.d.length <= SCHED_PART_CHARS && /^[A-Za-z0-9_-]*$/.test(v.d) && isInt(v.x, 1) ? (v as SchedPartValue) : null;
}

async function sha256(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A message as its parts; null: over SHARED_SEND_BYTES_MAX (it sends from here alone). */
export async function encodeMessage(m: SharedMessage): Promise<{ body: string; size: number; parts: string[]; hashes: string[] } | null> {
  const bytes = new TextEncoder().encode(JSON.stringify(m));
  if (bytes.length > SHARED_SEND_BYTES_MAX) return null;
  const text = toBase64Url(bytes);
  const parts: string[] = [];
  for (let at = 0; at < text.length || !parts.length; at += SCHED_PART_CHARS) parts.push(text.slice(at, at + SCHED_PART_CHARS));
  const hashes = await Promise.all(parts.map(sha256));
  return { body: (await sha256(text)).slice(0, 16), size: bytes.length, parts, hashes };
}

/** The message from its parts, each checked against its hash; null: one doesn't match, or it isn't a message. */
export async function decodeMessage(v: SchedValue, parts: readonly string[]): Promise<SharedMessage | null> {
  if (parts.length !== v.parts.length) return null;
  for (let i = 0; i < parts.length; i++) if ((await sha256(parts[i]!)) !== v.parts[i]) return null;
  const bytes = fromBase64Url(parts.join(""));
  if (!bytes || bytes.length !== v.size) return null;
  const m = parseJson(new TextDecoder().decode(bytes)) as Partial<SharedMessage> | null;
  const ok =
    !!m && Array.isArray(m.to) && m.to.every(isAddress) && Array.isArray(m.cc) && m.cc.every(isAddress) && Array.isArray(m.bcc) && m.bcc.every(isAddress) && typeof m.subject === "string" &&
    typeof m.bodyText === "string" && (m.bodyHtml === undefined || typeof m.bodyHtml === "string") && Array.isArray(m.attachments) &&
    m.attachments.every((a) => !!a && typeof a.filename === "string" && typeof a.mime === "string" && typeof a.data === "string" && (a.contentId === undefined || a.contentId === null || typeof a.contentId === "string"));
  if (!ok) return null;
  // plan 426: what goes is what the Scheduled list showed: its recipients (names too: the row shows them) and its subject
  // are the record's, exactly (the scheduling device writes both from the one message)
  const same = m.to!.length === v.to.length && m.to!.every((a, i) => a.name === v.to[i]!.name && a.email === v.to[i]!.email);
  return same && m.subject === v.subject ? (m as SharedMessage) : null;
}

export interface ScheduledKindsHost {
  /** this Mac's install (its own records come back to it only after a new epoch: they're never another device's send) */
  installId(): string | null;
  /** another device's send, or a newer revision of it, for an account this Mac holds (`holds`: its `accountKey`) */
  put(sendId: string, holds: string, value: SchedValue, raw: string): Promise<void>;
  /** a send's record was tombstoned (by its device, or by one that cancelled it or reported it) */
  removed(sendId: string): Promise<void>;
}

export function scheduledKinds(host: ScheduledKindsHost): KindAdapter[] {
  const record = (kind: string): KindAdapter => ({
    kind,
    family: null,
    whole: true,
    ttlMs: SCHED_TTL_MS,
    ttlFor: (value) => {
      const v = readSched(value);
      return v ? schedTtl(v.sendAt, v.at) : undefined;
    },
    applyRemote: async (c: RemoteChange) => {
      if (!isSendId(c.key)) throw new InvalidRecord();
      if (c.deleted) return host.removed(c.key);
      const v = readSched(c.value);
      if (!v) throw new InvalidRecord();
      // plan 435: each kind carries only its own (a conditional send under `sched` would lose its condition elsewhere)
      if (schedKindOf(v) !== kind) throw new InvalidRecord();
      if (v.from === host.installId()) return { ignored: "own send" };
      await host.put(c.key, c.holds, v, c.value);
    },
  });
  const part: KindAdapter = {
    kind: SCHED_PART_KIND,
    family: null,
    whole: true,
    ttlMs: SCHED_TTL_MS,
    ttlFor: (value) => readPart(value)?.x,
    // kept in the mirror as it came; put together only when its send is claimed here
    applyRemote: async (c: RemoteChange) => {
      if (!c.deleted && !readPart(c.value)) throw new InvalidRecord();
    },
  };
  return [record(SCHED_KIND), record(SCHED_IF_KIND), part];
}

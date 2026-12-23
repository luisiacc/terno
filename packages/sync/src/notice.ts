import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { frame, NOTICE_SEALED_BYTES } from "@terno/cloud-protocol";
import { open, seal } from "./seal";

/**
 * Plan 540 stage 3: one phone's notice, sealed by another of the person's devices. Terno's server and Apple carry it and
 * can't read it; the phone's notification extension opens it (`SealedNotice.swift`, against the same vectors:
 * `__vectors__/notice-v1.json`). A key of its own, K_notice, so that the extension holds nothing that opens anything else.
 */

/** the padded plaintext: every notice weighs the same */
export const NOTICE_PAD = 1024;
/** what the length prefix leaves (`pad`) */
const ROOM = NOTICE_PAD - 4;
const SENDER_BYTES = 200;
/** past this a Message-ID isn't carried: the tap opens the mailbox instead */
const REF_BYTES = 300;

/** who it's for and which notice it is, bound to the seal: another phone, epoch or notice never opens it */
export interface NoticeAd {
  install: string;
  epoch: number;
  id: string;
}

export interface NoticeWords {
  sender: string;
  subject: string;
  /** the mailbox's token (`holdsToken`), which the phone knows its account by */
  holds: string;
  /** the message's Message-ID, for the tap */
  ref?: string;
}

const utf8 = new TextEncoder();
const bytes = (s: string) => utf8.encode(s).length;
const ad = (a: NoticeAd) => frame("terno/share/v1", "notice", a.install, a.epoch, a.id);

/** the words within `max` bytes as JSON writes them, whole characters only */
function fit(text: string, max: number): string {
  const size = (s: string) => bytes(JSON.stringify(s)) - 2;
  if (size(text) <= max) return text;
  const chars = Array.from(text);
  let low = 0;
  let high = Math.min(chars.length, max);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (size(chars.slice(0, mid).join("")) + 3 <= max) low = mid;
    else high = mid - 1;
  }
  return `${chars.slice(0, low).join("").trimEnd()}…`;
}

const importKey = (kNotice: Uint8Array) => crypto.subtle.importKey("raw", new Uint8Array(kNotice), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);

export async function sealNotice(kNotice: Uint8Array, a: NoticeAd, words: NoticeWords): Promise<Uint8Array> {
  const ref = words.ref && bytes(JSON.stringify(words.ref)) <= REF_BYTES ? words.ref : undefined;
  const plain = { sender: fit(words.sender, SENDER_BYTES), holds: words.holds, ...(ref && { ref }) };
  const subject = fit(words.subject, ROOM - bytes(JSON.stringify({ ...plain, subject: "" })));
  return seal(await importKey(kNotice), ad(a), utf8.encode(JSON.stringify({ ...plain, subject })), NOTICE_PAD, NOTICE_SEALED_BYTES);
}

/** the extension's half, for tests and the vectors: null for anything that isn't this phone's, this epoch's, this notice's */
export async function openNotice(kNotice: Uint8Array, a: NoticeAd, sealed: Uint8Array): Promise<NoticeWords | null> {
  const plain = await open(await importKey(kNotice), ad(a), sealed);
  return plain ? (JSON.parse(new TextDecoder().decode(plain)) as NoticeWords) : null;
}

/**
 * A message's notice on one phone, the same whichever device makes it, so two devices never say it twice. Two phones have
 * different ones: Apple, which sees it (`apns-collapse-id`), can't tell they're the same mail.
 */
export function noticeId(kNoticeId: Uint8Array, install: string, holds: string, ref: string): Uint8Array {
  return hmac(sha256, kNoticeId, frame("terno/notice/v1", install, holds, ref));
}

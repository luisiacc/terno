import type { Address } from "@terno/core";
import type { Revision } from "./search";

/**
 * What autocomplete (plan 18) reads from a store: message headers, from the
 * same revisioned change log search follows, so its index is rebuilt rarely
 * and caught up cheaply, never per keystroke; and the user's own sent text,
 * which the writing-style corpus reads (plan 133).
 */

/** A message's headers. */
export interface ContactMessage {
  id: number;
  accountId: number;
  date: number;
  /** written by the user (Sent) */
  sent: boolean;
  spam: boolean;
  draft: boolean;
  /** plan 446: in Trash (deleted mail): recipients still come from it, but it's no evidence for Ask's lookup */
  trash: boolean;
  from: Address;
  to: readonly Address[];
  cc: readonly Address[];
  bcc: readonly Address[];
}

/** Sent mail with its stored body (at most the first 64 KB). */
export interface SentText {
  id: number;
  accountId: number;
  date: number;
  fromName: string;
  to: readonly Address[];
  text: string;
}

export interface ContactBatch {
  from: Revision;
  to: Revision;
  /** the newest committed state of every message the batch touched */
  messages: ContactMessage[];
  /** messages the batch touched that are gone */
  removed: number[];
  /** senders of received mail in the touched conversations that are now in spam */
  spamSenders: string[];
}

export interface ContactBuild {
  /** the log is retained from here until release() */
  from: Revision;
  messages(): AsyncIterable<readonly ContactMessage[]>;
  release(): Promise<void>;
}

export interface AutocompleteSource {
  /** where the index's snapshot lives (`<base>.contacts`); null: an in-memory database */
  readonly snapshotBase: string | null;
  /** the store kind and schema a snapshot must have been written for */
  readonly identity: string;
  head(): Promise<Revision>;
  /** batches in (after, through], oldest first; a gap or another epoch throws RevisionError (rebuild) */
  changes(after: Revision, through: Revision, maxCommits: number): Promise<ContactBatch[]>;
  beginBuild(): Promise<ContactBuild>;
  /** sent mail with a body among these ids */
  sentTexts(ids: readonly number[]): Promise<SentText[]>;
}

/** Address lists as stored (JSON), tolerant of anything malformed. */
export function addressesOf(json: string | null | undefined): Address[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    if (!Array.isArray(v)) return [];
    const out: Address[] = [];
    for (const a of v) if (a && typeof a === "object" && typeof (a as Address).email === "string") out.push({ name: typeof (a as Address).name === "string" ? (a as Address).name : "", email: (a as Address).email });
    return out;
  } catch {
    return [];
  }
}

/** Characters of sent text served per message. */
export const SENT_TEXT_MAX = 65_536;
/** Sent messages larger than this (raw size, attachments included) aren't learned from: a forward or a file, and a body never read whole. */
export const SENT_SIZE_MAX = 512 * 1024;

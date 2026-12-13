import { z } from "zod";
import { isValidEmail } from "../address";
import { personKey } from "../people";
import { normalizeText } from "../text";
import type { Address, MessageDetail, ThreadDetail } from "../types";

/**
 * Plan 433: before you send. Three local checks over a draft and the conversation it answers (no AI, no requests); the
 * composer shows the first that finds something as one line.
 */

/** What this draft has been told about already (×, or Read it): kept with the draft, so a finding doesn't come back. */
export interface DraftChecks {
  /** replies seen or dismissed, by message id */
  replied?: number[];
  /** people the quote may reach, dismissed (personKey) */
  quote?: string[];
  attachment?: true;
}

export const DRAFT_CHECKS_MAX = { replied: 200, quote: 500 } as const;

export const draftChecksSchema = z
  .object({
    replied: z.array(z.number().int().positive()).max(DRAFT_CHECKS_MAX.replied).optional(),
    quote: z.array(z.string().min(1).max(320)).max(DRAFT_CHECKS_MAX.quote).optional(),
    attachment: z.literal(true).optional(),
  })
  .strict();

/** Stored checks, or null for anything this version doesn't know (plan 267: read unknown, never fail). */
export function parseDraftChecks(json: string | null | undefined): DraftChecks | null {
  if (!json) return null;
  try {
    const r = draftChecksSchema.safeParse(JSON.parse(json));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** The checks with more added: the newest kept within the bounds, so a save is never refused for them. */
export function withChecks(was: DraftChecks | null | undefined, add: DraftChecks): DraftChecks {
  const merge = <T>(a: readonly T[] | undefined, b: readonly T[] | undefined, max: number): T[] | undefined => {
    if (!a?.length && !b?.length) return undefined;
    return [...new Set([...(a ?? []), ...(b ?? [])])].slice(-max);
  };
  const replied = merge(was?.replied, add.replied, DRAFT_CHECKS_MAX.replied);
  const quote = merge(was?.quote, add.quote, DRAFT_CHECKS_MAX.quote);
  return { ...(replied ? { replied } : {}), ...(quote ? { quote } : {}), ...(was?.attachment || add.attachment ? { attachment: true as const } : {}) };
}

/** My addresses in a conversation (`identitiesIn`). */
export type IsMine = (email: string) => boolean;

export interface RepliedFinding {
  kind: "replied";
  /** who, in the order they wrote */
  people: Address[];
  /** the replies, oldest first */
  messageIds: number[];
  /** the newest one's date */
  newest: number;
}

export interface QuoteFinding {
  kind: "quote";
  people: Address[];
}

export type BeforeSendFinding = RepliedFinding | QuoteFinding | { kind: "attachment" };

const after = (a: MessageDetail, b: MessageDetail) => a.date > b.date || (a.date === b.date && a.id > b.id);

/**
 * 1. Someone wrote in the conversation after the message this reply answers, and it's still unread (the reader reads on
 * showing, plan 225: an arrival while the conversation stays open isn't). Mine, drafts, Spam and Trash don't count.
 */
export function repliedSince(detail: ThreadDetail, sourceId: number | null, mine: IsMine, seen: readonly number[] = []): RepliedFinding | null {
  if (sourceId === null) return null;
  const source = detail.messages.find((m) => m.id === sourceId);
  if (!source) return null;
  const skip = new Set(seen);
  const replies = detail.messages
    .filter((m) => after(m, source) && !m.isRead && !m.isSent && !m.isDraft && !m.isSpam && !m.isTrash && !skip.has(m.id) && !mine(m.from.email))
    .sort((a, b) => (after(a, b) ? 1 : -1));
  if (!replies.length) return null;
  const people = new Map<string, Address>();
  for (const m of replies) if (!people.has(personKey(m.from.email))) people.set(personKey(m.from.email), m.from);
  return { kind: "replied", people: [...people.values()], messageIds: replies.map((m) => m.id), newest: replies[replies.length - 1]!.date };
}

/**
 * 3. A recipient who wasn't on the message the quote is (its From, To, Cc and Reply-To: the quote is that message's text
 * with the history it carried, so it reached exactly them). Forwards don't ask: sharing is what they're for.
 */
export function quoteNewcomers(recipients: readonly Address[], source: MessageDetail, mine: IsMine, dismissed: readonly string[] = []): QuoteFinding | null {
  const on = new Set([source.from, ...source.to, ...source.cc, ...source.replyTo].map((a) => personKey(a.email)));
  for (const key of dismissed) on.add(key);
  const people = new Map<string, Address>();
  for (const a of recipients) {
    const key = personKey(a.email);
    if (!isValidEmail(a.email) || on.has(key) || people.has(key) || mine(a.email)) continue;
    people.set(key, a);
  }
  return people.size ? { kind: "quote", people: [...people.values()] } : null;
}

/**
 * 2. Your own text says it sends a file. Sending phrasing only: a bare "attachment" or "the attached" is as often theirs
 * ("thanks for the attached contract"). Every language's list is read, whatever the app's: people write in more than one.
 * Matched lowercased with accents off; a sentence's start is after . ! ? : ; ( ¡ or a line break (spaces and tabs only after
 * it: a run of blank lines is never walked again from each break). Not when it says no ("no te adjunto…", "se adjunta
 * nada") or offers in a question ("¿Te adjunto el contrato?").
 */
const START = String.raw`(?:^|[.!?:;(\n¡])[ \t]*`;
/** not right after a question's opening: there it offers ("¿Te lo adjunto?") */
const OFFER = String.raw`(?<!¿[ \t]?)`;
const NOT = String.raw`(?<!\bno )`;
export const ATTACH_PHRASES: Record<"en" | "es", readonly RegExp[]> = {
  en: [
    /\b(?:i|we)(?:'ve| have)? (?:just |also |now )?(?:attached|enclosed)\b/,
    /\b(?:i'm|i am|we're|we are) (?:also |now )?attaching\b/,
    new RegExp(`${START}(?:attached|attaching|enclosed)\\b`),
    new RegExp(`(?:${START}|\\b(?:please|kindly) )(?:find|see) (?:the )?(?:attached|enclosed)\\b`),
    /\battached (?:please find|you(?:'ll| will) find|herewith)\b/,
    /\bhere(?:'s| is| are) (?:the |an |my |our )?attach(?:ment|ments|ed)\b/,
    /\b(?:i'm|i am|we're|we are) sending\b[^.!?\n]{0,60}\b(?:attached|as an attachment)\b/,
    // "The signed contract is attached." as a whole statement: a sentence that ends on it, with no question or no in it
    new RegExp(`(?:${START})(?![^.!?;\\n]*(?:\\b(?:not|no|if|whether|where|why|how|when)\\b|n't))[^.!?;\\n?]*\\b(?:is|are) (?:also |now )?attached(?: (?:here|below|to this (?:email|message)))?[ \\t]*(?:[.!;\\n]|$)`),
  ],
  es: [
    new RegExp(`${NOT}${OFFER}\\b(?:te|le|les|os|ya) (?:lo |la |los |las )?(?:adjunto|adjuntamos|adjunte)\\b`),
    new RegExp(`${START}adjunt[oa]s?\\b`),
    // "adjunto el…" alone (after a pronoun the "te adjunto" line, with its guards, reads it)
    /(?<!¿[ \t]?)(?<!\b(?:el|del|al|tu|su|un|ese|este|no|te|le|les|os|lo|la|los|las) )\badjunto (?:el|la|los|las|un|una|unos|unas|mi|mis|nuestro|nuestra|nuestros|nuestras|tambien|aqui|ahora)\b/,
    new RegExp(`${NOT}\\b(?:va|van|ira|iran) adjunt[oa]s?\\b`),
    new RegExp(`${NOT}\\b(?:he|hemos) adjuntado\\b`),
    new RegExp(`${NOT}\\bse adjunta(?:n)?\\b(?! (?:nada|ningun))`),
    /\b(?:encontraras|encontrara|encontraran|encuentras|encuentra|encuentran) adjunt[oa]s?\b/,
    new RegExp(`${NOT}\\b(?:te|le|les|os) (?:envio|enviamos|mando|mandamos|paso|pasamos|remito|remitimos|comparto|dejo)\\b[^.!?\\n]{0,60}\\b(?:adjunt[oa]s?|en (?:el )?adjunto)\\b`),
  ],
};

const EVERY_PHRASE = Object.values(ATTACH_PHRASES).flat();

/** What's read: past this, the start of a long message says it if anything does. */
export const ATTACH_SCAN_LIMIT = 20_000;

/** The text you wrote, for the scan: no pasted `>` lines, nothing in quotation marks ("The template says “see attached.”"). */
function ownWords(text: string): string {
  const lines = text.slice(0, ATTACH_SCAN_LIMIT).split("\n").filter((line) => !/^\s*>/.test(line)).join("\n");
  const quoted = lines.replace(/“[^”\n]{0,300}”|"[^"\n]{0,300}"|«[^»\n]{0,300}»|„[^“”\n]{0,300}[“”]/g, " ");
  return normalizeText(quoted.replace(/[’‘`´]/g, "'"));
}

export function mentionsAttachment(text: string): boolean {
  if (text.length > ATTACH_SCAN_LIMIT) text = text.slice(0, ATTACH_SCAN_LIMIT);
  if (!/adjunt|attach|enclos/i.test(text)) return false;
  const words = ownWords(text);
  return EVERY_PHRASE.some((re) => re.test(words));
}

/** One line at a time: a reply that came in, then the quote's newcomers, then the missing file. */
export function beforeSendFinding(found: { replied: RepliedFinding | null; quote: QuoteFinding | null; attachment: boolean }): BeforeSendFinding | null {
  return found.replied ?? found.quote ?? (found.attachment ? { kind: "attachment" } : null);
}

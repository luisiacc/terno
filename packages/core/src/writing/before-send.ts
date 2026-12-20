import { z } from "zod";
import { isValidEmail } from "../address";
import { personKey } from "../people";
import { normalizeText } from "../text";
import type { Address, MessageDetail, ThreadDetail } from "../types";

/**
 * Plan 433: before you send. Four local checks over a draft and the conversation it answers (no AI, no requests); the
 * composer shows the first that finds something as one line.
 */

/** What this draft has been told about already (×, or Read it): kept with the draft, so a finding doesn't come back. */
export interface DraftChecks {
  /** replies seen or dismissed, by message id */
  replied?: number[];
  /** people the quote may reach, dismissed: `<source message id>:<personKey>` (another message's quote asks again) */
  quote?: string[];
  attachment?: true;
  /** plan 434: the file offer put away (×), by the message whose ask it answered (a reply to another asks again) */
  sentFile?: number[];
  /** plan 511: times it names that something is in the way of, put away: their starts */
  times?: number[];
}

export const DRAFT_CHECKS_MAX = { replied: 200, quote: 500, sentFile: 50, times: 50 } as const;

export const draftChecksSchema = z
  .object({
    replied: z.array(z.number().int().positive()).max(DRAFT_CHECKS_MAX.replied).optional(),
    quote: z.array(z.string().min(1).max(340)).max(DRAFT_CHECKS_MAX.quote).optional(),
    attachment: z.literal(true).optional(),
    sentFile: z.array(z.number().int().positive()).max(DRAFT_CHECKS_MAX.sentFile).optional(),
    times: z.array(z.number().int()).max(DRAFT_CHECKS_MAX.times).optional(),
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
  const sentFile = merge(was?.sentFile, add.sentFile, DRAFT_CHECKS_MAX.sentFile);
  const times = merge(was?.times, add.times, DRAFT_CHECKS_MAX.times);
  return { ...(replied ? { replied } : {}), ...(quote ? { quote } : {}), ...(was?.attachment || add.attachment ? { attachment: true as const } : {}), ...(sentFile ? { sentFile } : {}), ...(times ? { times } : {}) };
}

/** The checks with some taken out again (an Undo of ×, rating round 2): anything added since stays. */
export function withoutChecks(was: DraftChecks | null | undefined, remove: DraftChecks): DraftChecks {
  const drop = <T>(a: readonly T[] | undefined, b: readonly T[] | undefined): T[] | undefined => {
    const out = (a ?? []).filter((x) => !b?.includes(x));
    return out.length ? out : undefined;
  };
  const replied = drop(was?.replied, remove.replied);
  const quote = drop(was?.quote, remove.quote);
  const sentFile = drop(was?.sentFile, remove.sentFile);
  const times = drop(was?.times, remove.times);
  return { ...(replied ? { replied } : {}), ...(quote ? { quote } : {}), ...(was?.attachment && !remove.attachment ? { attachment: true as const } : {}), ...(sentFile ? { sentFile } : {}), ...(times ? { times } : {}) };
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
  /** the message quoted */
  sourceId: number;
  people: Address[];
}

/** What a × on the quote keeps: these people, for this message's quote (a reply turned to another, by any path, asks again). */
export const quoteDismissal = (f: QuoteFinding): string[] => f.people.map((p) => `${f.sourceId}:${personKey(p.email)}`);

/** Plan 511: times the draft offers or says yes to that something in the calendar is in the way of, the earliest first. */
export interface ClashFinding {
  kind: "clash";
  /** `window`: any time in it, and something's in it (plan 517) */
  times: { startMs: number; endMs: number; window?: true; title: string }[];
}

export type BeforeSendFinding = RepliedFinding | QuoteFinding | ClashFinding | { kind: "attachment" };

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
  // as replyFields reads them: a list a message doesn't carry is empty (a check never breaks the composer it sits in)
  const on = new Set([source.from, ...(source.to ?? []), ...(source.cc ?? []), ...(source.replyTo ?? [])].map((a) => personKey(a.email)));
  const told = `${source.id}:`;
  for (const key of dismissed) if (key.startsWith(told)) on.add(key.slice(told.length));
  const people = new Map<string, Address>();
  for (const a of recipients) {
    const key = personKey(a.email);
    if (!isValidEmail(a.email) || on.has(key) || people.has(key) || mine(a.email)) continue;
    people.set(key, a);
  }
  return people.size ? { kind: "quote", sourceId: source.id, people: [...people.values()] } : null;
}

/**
 * 2. Your own text says it sends a file. Sending phrasing only: a bare "attachment" or "the attached" is as often theirs
 * ("thanks for the attached contract"). Every language's list is read, whatever the app's: people write in more than one.
 * Read a sentence at a time (it ends at . ! ? : ; or a line break; ( ¡ ¿ open one), lowercased with accents off, each
 * sentence once: nothing is walked again from another start, so a paste of blank lines or spaces stays linear. Not when it
 * says no ("no te he adjuntado…", "se adjunta nada"), nor a question that offers ("¿Te adjunto el contrato?").
 */
/** not after a no: "no te (lo) adjunto", "no te he adjuntado" */
const NOT = String.raw`(?<!\bno (?:(?:te|le|les|os|se|me|nos) )?(?:(?:lo|la|los|las) )?)`;
export const ATTACH_PHRASES: Record<"en" | "es", readonly RegExp[]> = {
  en: [
    /\b(?:i|we)(?:'ve| have)? (?:just |also |now )?(?:attached|enclosed)\b/,
    /\b(?:i'm|i am|we're|we are) (?:also |now )?attaching\b/,
    /^(?:attached|attaching|enclosed)\b/,
    // "Please see the attached plan", "You can find the attached deck": at a sentence's start or after a please, never
    // "Did you see the attached…?" (rating round 2), nor "If you can see the attached plan, …" (Codex's code review)
    /(?:^|\b(?:please|kindly) )(?:(?:you can|you could|you'll|you will) )?(?:find|see|review|check|open|look at|take a look at|have a look at) (?:the |my |our )?(?:attached|enclosed)\b/,
    // "You can find the plan attached", "Please see the signed contract enclosed"; never "see if it is attached"
    /(?:^|\b(?:please|kindly) )(?:(?:you can|you could|you'll|you will) )?(?:find|see) (?:the |my |our )?(?:(?!(?:if|whether|that|it|is|are|was|were)\b)[a-z0-9-]+ ){1,3}(?:attached|enclosed)\b/,
    /\battached (?:please find|you(?:'ll| will) find|herewith)\b/,
    /\bhere(?:'s| is| are) (?:the |an |my |our )?attach(?:ment|ments|ed)\b/,
    /\b(?:i'm|i am|we're|we are) sending\b.{0,60}\b(?:attached|as an attachment)\b/,
  ],
  es: [
    new RegExp(`${NOT}\\b(?:te|le|les|os|ya) (?:lo |la |los |las )?(?:adjunto|adjuntamos|adjunte)\\b`),
    /^adjunt[oa]s?\b/,
    // "adjunto el…" alone (after a pronoun the "te adjunto" line, with its guards, reads it)
    /(?<!\b(?:el|del|al|tu|su|un|ese|este|no|te|le|les|os|lo|la|los|las) )\badjunto (?:el|la|los|las|un|una|unos|unas|mi|mis|nuestro|nuestra|nuestros|nuestras|tambien|aqui|ahora)\b/,
    new RegExp(`${NOT}\\b(?:va|van|ira|iran) adjunt[oa]s?\\b`),
    new RegExp(`${NOT}\\b(?:he|hemos) adjuntado\\b`),
    new RegExp(`${NOT}\\bse adjunta(?:n)?\\b(?! (?:nada|ningun))`),
    /\b(?:encontraras|encontrara|encontraran|encuentras|encuentra|encuentran) adjunt[oa]s?\b/,
    // "Mira el plan adjunto", "Revisa los archivos adjuntos": a sentence that opens on looking at it (rating round 2), not
    // on checking whether it is ("Revisa si está adjunto", Codex's code review)
    /^(?:por favor,? )?(?:ve|mira|revisa|consulta|abre|echa(?:le)? un (?:vistazo|ojo) a) (?:el |la |los |las |mi |mis |nuestro |nuestra |nuestros |nuestras )?(?:(?!(?:si|que|donde|como|cuando|esta|estan)\b)[a-z0-9-]+ ){0,3}adjunt[oa]s?\b/,
    new RegExp(`${NOT}\\b(?:te|le|les|os) (?:envio|enviamos|mando|mandamos|paso|pasamos|remito|remitimos|comparto|dejo)\\b.{0,60}\\b(?:adjunt[oa]s?|en (?:el )?adjunto)\\b`),
  ],
};

const EVERY_PHRASE = Object.values(ATTACH_PHRASES).flat();

/** "The signed contract is attached." as a whole statement: a sentence that ends on it ("…, as requested" too) */
const STATED = /\b(?:is|are) (?:also |now )?attached(?: (?:here|below|to this (?:email|message)))?(?:,? (?:as (?:requested|promised|discussed|agreed)|for your (?:review|reference|records)))?$/;
/** …with no no, condition or ask in it ("I don't know if it's attached", "Please check the file is attached") */
const HEDGED = /\b(?:not|no|if|whether|where|why|how|when|check|make sure|ensure|confirm|verify)\b|n't/;
/** "El plan está adjunto.", the same in Spanish (accents gone: `normalizeText`) */
const STATED_ES = /\b(?:esta|estan) (?:ya |tambien )?adjunt[oa]s?(?: (?:aqui|abajo|a este (?:correo|mensaje)))?$/;
/** (not a bare "que": "El documento que pediste está adjunto." states it, Codex's code review) */
const HEDGED_ES = /\b(?:no|si|donde|por que|como|cuando|revisa|comprueba|confirma|asegurate|verifica|supongo|creo|imagino|quizas?|tal vez|a lo mejor)\b/;
/** "Hi Dana, …", "Hola Ana, …": a greeting's clause before the sentence proper, which then starts after it (rating round 2) */
const GREETING = /^(?:hi|hello|hey|dear|good (?:morning|afternoon|evening)|thanks|thank you|hola|buenas|buenos dias|buenas tardes|estimad[oa]s?|querid[oa]s?|gracias)\b[^,.!?]{0,40},\s*/;
/** a question that offers rather than sends: "¿Te lo adjunto?", "¿Quieres que te adjunte el contrato?" */
const OFFERS = /^(?:(?:te|le|les|os) )?(?:(?:lo|la|los|las) )?adjunt|\bque (?:te|le|les|os) (?:lo |la |los |las )?adjunte(?:mos)?\b/;

/** What's read: past this, the start of a long message says it if anything does. */
export const ATTACH_SCAN_LIMIT = 20_000;

/** The text you wrote, for the scan: no pasted `>` lines, nothing in quotation marks ("The template says “see attached.”"). */
function ownWords(text: string): string {
  const lines = text.split("\n").filter((line) => !/^\s*>/.test(line)).join("\n");
  const quoted = lines.replace(/“[^”\n]{0,300}”|"[^"\n]{0,300}"|«[^»\n]{0,300}»|„[^“”\n]{0,300}[“”]/g, " ");
  return normalizeText(quoted.replace(/[’‘`´]/g, "'"));
}

function sentenceSays(piece: string): boolean {
  const opened = piece.trimStart();
  const asks = opened.startsWith("¿");
  let s = opened;
  while (s && "(¡¿".includes(s[0]!)) s = s.slice(1).trimStart();
  if (!/adjunt|attach|enclos/.test(s)) return false;
  s = s.replace(GREETING, "");
  if (asks && OFFERS.test(s)) return false;
  if (EVERY_PHRASE.some((re) => re.test(s))) return true;
  const question = /\?\s*$/.test(s);
  let body = s.trimEnd();
  if (".!;:".includes(body.slice(-1))) body = body.slice(0, -1).trimEnd();
  return !question && !asks && ((STATED.test(body) && !HEDGED.test(body)) || (STATED_ES.test(body) && !HEDGED_ES.test(body)));
}

export function mentionsAttachment(text: string): boolean {
  if (text.length > ATTACH_SCAN_LIMIT) text = text.slice(0, ATTACH_SCAN_LIMIT);
  if (!/adjunt|attach|enclos/i.test(text)) return false;
  return ownWords(text).split(/(?<=[.!?:;\n])|(?=[(¡¿])/).some(sentenceSays);
}

/** One line at a time: a reply that came in, then the quote's newcomers, then the missing file, then a time that's taken. */
export function beforeSendFinding(found: { replied: RepliedFinding | null; quote: QuoteFinding | null; attachment: boolean; clash?: ClashFinding | null }): BeforeSendFinding | null {
  return found.replied ?? found.quote ?? (found.attachment ? { kind: "attachment" } : (found.clash ?? null));
}

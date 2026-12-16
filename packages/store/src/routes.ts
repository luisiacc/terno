import { addressKey, registrableDomain, senderHost } from "@terno/core";

/**
 * Plan 484: addresses that reach you. A route of an account is an address that isn't yours (you never send from it) but
 * whose mail lands in that account: a forward or an alias (a domain's email routing of support@ to your mailbox, a
 * Workspace alias). It reaches exactly one thing, whether the reader is addressed (`readerIn`); it is never "yours" (its
 * mail isn't your sent mail, plan 17's `own`).
 *
 * Learned from evidence: received mail to one address, none of yours in To or Cc, no List-Id, from senders of several
 * domains other than the address's own (a Bcc is one sender, a colleague group one domain).
 */

/** distinct outside sender domains that make an address a route */
export const ROUTE_DOMAINS = 3;
/** evidence older than this is no longer counted (and pruned) */
export const ROUTE_WINDOW_MS = 180 * 86_400_000;
/** the evidence table's bound, oldest first out */
export const ROUTE_EVIDENCE_MAX = 5_000;
/** routes per account, removed ones included: past it a new one isn't learned */
export const ROUTES_MAX = 50;
/** a new route's repair reads the account's mail of this many days (the dated check's window) */
export const ROUTE_REPAIR_MS = 14 * 86_400_000;

export interface Route {
  accountId: number;
  /** its `addressKey` */
  address: string;
  learnedAt: number;
  /** removed in Settings: kept so it's never learned again */
  removedAt: number | null;
}

/** A received message as the evidence rule reads it. */
export interface RouteMessage {
  fromEmail: string;
  to: readonly { email: string }[];
  cc: readonly { email: string }[];
  listId: string | null;
  sent: boolean;
  draft: boolean;
  spam: boolean;
  trash: boolean;
}

/**
 * A stored message's recipients as the evidence rule reads them, or null when a list was too long to keep (the Codex code
 * review, 8: whether you're among them can't be known, so it's no evidence)
 */
export function storedRecipients(toJson: string | null | undefined, ccJson: string | null | undefined, parse: (json: string | null | undefined) => { addresses: string[]; tooLong: boolean }): { to: { email: string }[]; cc: { email: string }[] } | null {
  const to = parse(toJson);
  const cc = parse(ccJson);
  if (to.tooLong || cc.tooLong) return null;
  return { to: to.addresses.map((email) => ({ email })), cc: cc.addresses.map((email) => ({ email })) };
}

/**
 * The one piece of evidence a message gives, or none (the Codex review, point 10: only a sole recipient, so a co-recipient
 * is never learned and the order mail arrives in changes nothing). `reaches`: whether an address already reaches this
 * account (yours, or a route of it); `own`: whether it's yours (the sender may not be).
 */
export function routeEvidence(m: RouteMessage, reaches: (key: string) => boolean, own: (key: string) => boolean): { address: string; domain: string } | null {
  if (m.sent || m.draft || m.spam || m.trash || m.listId !== null || m.to.length !== 1) return null;
  const sender = addressKey(m.fromEmail);
  if (!sender.includes("@") || own(sender)) return null;
  if (m.cc.some((r) => reaches(addressKey(r.email)))) return null;
  const address = addressKey(m.to[0]!.email);
  if (!address.includes("@") || address === sender || reaches(address)) return null;
  const host = senderHost(sender);
  const domain = host && registrableDomain(host);
  const theirs = senderHost(address);
  if (!domain || !theirs) return null;
  // a colleague writing to a group of their own organization is that organization's mail, never a route
  if ((registrableDomain(theirs) ?? theirs) === domain) return null;
  return { address, domain };
}

/** Plan 484 (the Codex review, point 3): the recipients a reading takes as the reader, as `addressKey`s. */
export function readerKeys(to: readonly { email: string }[], cc: readonly { email: string }[], reaches: ReadonlySet<string>): string[] {
  return [...to, ...cc].map((r) => addressKey(r.email)).filter((k) => reaches.has(k));
}

/**
 * Plan 484: the store's side of routes. Learning happens in the ingest commit and in the backfill; these are what the
 * backend and Settings ask.
 */
export interface RoutesStore {
  /** every account's routes, removed ones too, newest first */
  list(): Promise<Route[]>;
  /** the account's live routes (`addressKey`s): what `dated.source` reads */
  of(accountId: number): Promise<Set<string>>;
  /** Settings' remove: the route stops counting and is never learned again; false when there was none */
  remove(accountId: number, address: string, now: number): Promise<boolean>;
  /** the remove's Undo: the route counts again, and its repair is queued again (it may not have run); false when it wasn't removed */
  restore(accountId: number, address: string): Promise<boolean>;
  /**
   * The mail stored before routes, in slices of at most `limit` message ids, newest window first: received mail of the last
   * `ROUTE_WINDOW_MS` read as ingest would have. Done once (the migration queued it).
   */
  backfill(o: { limit: number; now: number }): Promise<{ processed: number; more: boolean }>;
  idle(): Promise<boolean>;
  /** routes learned and not yet repaired (the Codex review, point 9): the dated reader takes them one at a time */
  repairs: {
    /** every route still to repair, oldest account first (a handful: at most `ROUTES_MAX` an account) */
    pending(): Promise<{ accountId: number; address: string }[]>;
    done(accountId: number, address: string): Promise<void>;
    /**
     * What the repair touches, within the account's received mail since `since` (at most `walk` newest messages looked at,
     * recipients being unindexed JSON), in one walk for all the account's routes to repair (the Codex code review, 6): to
     * one of `addresses`, read "nothing asked" with no item and nothing your words made (`reread`, at most `limit`), and the
     * open dated requests read from such mail that aren't shown early (`early`, their ids)
     */
    candidates(o: { accountId: number; addresses: readonly string[]; since: number; walk: number; limit: number }): Promise<{ reread: number[]; early: number[] }>;
    /**
     * Whether a repair's message still wants one, as it's taken (the Codex code review, 5): read "nothing asked", with no
     * dated item and nothing your words made from it since
     */
    eligible(messageId: number): Promise<boolean>;
    /**
     * Marks these messages for the dated reader again as a repair (a scan mark, its verdict kept until a reading replaces
     * it: the Codex review, point 4); one already marked isn't. Returns how many were marked.
     */
    queue(messageIds: readonly number[], now: number): Promise<number>;
    /**
     * whether a mark is a repair's: the reader keeps only new requests from it (point 5). Only the mark the repair queued
     * (the Codex code review, 7): a note left by a mark consumed some other way never restricts a later reading
     */
    rereading(messageId: number): Promise<boolean>;
    /** the repair's reading is over (read, or dropped) */
    reread(messageId: number): Promise<void>;
  };
}

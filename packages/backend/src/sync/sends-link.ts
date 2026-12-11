import { fromBase64Url, toBase64Url } from "@terno/cloud-protocol";
import { openRecord, sealRecord, type ShareKeys } from "@terno/sync";
import type { Schema, ShareResult, ShareTransport } from "./transport";

/**
 * Plan 371 §2: a shared scheduled send's way to the account's share object. The records engine is one while this Mac
 * syncs; while Pro is lapsed, the light link (plan 321's `HomesLink`) is another, for what needs no Pro: a report, a
 * status, a cancel. Every `sends/*` route is signed in the epoch, and what a report says (the Message-ID, why it was given
 * back) goes sealed under the epoch's key, bound to the send, its revision and the epoch (revision 7).
 */

export type SendsRoute = "sends/set" | "sends/claim" | "sends/report" | "sends/status";

export interface SendsLink {
  readonly installId: string;
  /** the Terno account whose object this is (a send is bound to the one it was scheduled under, Astra's review 5) */
  readonly acct: string;
  /** the server's time now (a claim is granted on its clock, revision 3) */
  serverNow(): number;
  /** a signed `sends/*` call in this epoch (its epoch added); null once stopped or with no transport */
  sends<T>(route: SendsRoute, body: Record<string, unknown>, schema: Schema<T>): Promise<ShareResult<T> | null>;
  sealOutcome(sendId: string, revision: number, plain: string): Promise<string>;
  /** null: not this epoch's, or not this send's */
  openOutcome(sendId: string, revision: number, sealed: string): Promise<string | null>;
}

const OUTCOME_KIND = "sendOutcome";
const utf8 = new TextEncoder();
const ad = (sendId: string, revision: number, epoch: number) => ({ kind: OUTCOME_KIND, id: utf8.encode(sendId), epoch, hlc: `rev:${revision}`, holds: "" });

export async function sealOutcome(keys: ShareKeys, epoch: number, sendId: string, revision: number, plain: string): Promise<string> {
  return toBase64Url(await sealRecord(keys.kSeal, ad(sendId, revision, epoch), utf8.encode(plain)));
}

export async function openOutcome(keys: ShareKeys, epoch: number, sendId: string, revision: number, sealed: string): Promise<string | null> {
  const bytes = fromBase64Url(sealed);
  const plain = bytes && (await openRecord(keys.kSeal, ad(sendId, revision, epoch), bytes));
  return plain ? new TextDecoder().decode(plain) : null;
}

export function callSends<T>(t: ShareTransport, keys: ShareKeys, epoch: number, route: SendsRoute, body: Record<string, unknown>, schema: Schema<T>, signal?: AbortSignal): Promise<ShareResult<T>> {
  return t.call(route, { ...body, epoch }, schema, { sign: { keys, epoch, route }, ...(signal && { signal }) });
}

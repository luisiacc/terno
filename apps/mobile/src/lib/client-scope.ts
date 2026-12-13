import { alike } from "@terno/client/alike";
import type { LiveBootstrap } from "@terno/client/boot";
import type { PagedState, PagedThreads, PageSource } from "@terno/client/paged";
import type { Counts } from "@terno/core";
import type { Bootstrap } from "@terno/core/rpc";

/**
 * What a screen shows is its client's: a list's rows and handle, the bootstrap's snapshot, its failure and its retry are
 * kept with the client they came from, and another client's are never shown (Astra's review 4; step 2's, 12 and 13).
 */

const START: PagedState = { items: [], loading: true, done: false, error: null };

export interface Held {
  /** the subscription that pushed it: a later one for the same question is another (Astra's review, 4) */
  list: PagedThreads;
  /** whose rows: another client's are never shown, kept or not (Astra's step 2 review, 12) */
  client: object;
  key: string;
  /** the accounts it was asked in (`accountScope`): another's rows are never kept (Astra's review, 12) */
  scope: string;
  state: PagedState;
  /** its subscription ended: its rows may still be shown (`keep`), never acted on */
  ended: boolean;
}

/** The accounts a list or search names (plan 382: a space's), as part of what may be kept between questions */
export function accountScope(source: PageSource | null): string {
  if (source === null) return "";
  const p = "search" in source ? source.search : source.list;
  return JSON.stringify([p.accounts ?? null, "accountId" in p ? (p.accountId ?? null) : null]);
}

/**
 * What a screen asking `key` of `client` shows of what it holds (Astra's review 4; step 2's, 12). `keep` keeps the last
 * question's rows only within the same accounts: another space's never show (plan 382, Astra's review, 12). `of`: the
 * question the rows shown answer (a kept list's is the last one's: plan 428 marks them with their own words).
 */
export function pagedShown(held: Held | null, client: object, key: string | null, keep: boolean, scope = ""): PagedState & { list: PagedThreads | null; stale: boolean; of: string | null } {
  const mine = held !== null && held.client === client;
  if (mine && !held.ended && held.key === key) return { ...held.state, list: held.list, stale: false, of: key };
  return keep && mine && key !== null && held.scope === scope ? { ...held.state, loading: true, list: null, stale: true, of: held.key } : { ...START, list: null, stale: false, of: null };
}

/** Plan 428: the words a list's question searched for (`of`, a source's key); null for a mailbox's or none */
export function searchOf(key: string | null): string | null {
  if (key === null) return null;
  const source = JSON.parse(key) as PageSource;
  return "search" in source ? source.search.query : null;
}

/** What the provider shows for `client`: only its own snapshot, its own live store, and its own failure */
/** plan 425: the app's boot without its counts (`useCounts` has them) */
export type Boot = Omit<Bootstrap, "counts">;

export interface HeldBoot {
  client: object;
  boot: Boot;
  counts: Counts;
}

/** plan 425: a publish's snapshot, each half the object held before when it says the same (Codex review, 8) */
export function steady(was: HeldBoot | null, client: object, next: Bootstrap): HeldBoot {
  const { counts, ...boot } = next;
  const mine = was && was.client === client ? was : null;
  const sameBoot = mine !== null && alike(mine.boot, boot);
  const sameCounts = mine !== null && alike(mine.counts, counts);
  if (mine && sameBoot && sameCounts) return mine;
  return { client, boot: sameBoot ? mine!.boot : boot, counts: sameCounts ? mine!.counts : counts };
}

export function bootShown<B = Bootstrap>(held: { client: object; boot: B } | null, live: { client: object; live: LiveBootstrap } | null, failed: object | null, client: object) {
  const boot = held && held.client === client ? held.boot : null;
  const mine = live && live.client === client ? live.live : null;
  return { boot, mine, failing: failed === client && !boot };
}

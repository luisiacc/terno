/**
 * Plan 326: spaces, a view over one or more accounts, and the account scope every read and action of the window takes.
 *
 * A read names its accounts as `accountId` (one) and/or `accounts` (a set: a space). `accountScope` turns both into one
 * canonical answer, once, so a list, a search, a count and a bulk action never disagree on which accounts they reach.
 */

/** What a read may reach: every account, one, a set of two or more (sorted, unique), or none at all. */
export type AccountScope = { kind: "all" } | { kind: "one"; id: number } | { kind: "set"; ids: readonly number[] } | { kind: "none" };

/** The most accounts a space holds (People's index covers this many at once, plan 287). */
export const SPACE_ACCOUNTS_MAX = 32;

/** One read's accounts: `accountId` inside `accounts` when both are given (outside: none); an empty set is none. */
export function accountScope(p: { accountId?: number; accounts?: readonly number[] }): AccountScope {
  if (p.accounts === undefined) return p.accountId === undefined ? { kind: "all" } : { kind: "one", id: p.accountId };
  const ids = [...new Set(p.accounts)].sort((a, b) => a - b);
  if (p.accountId !== undefined) return ids.includes(p.accountId) ? { kind: "one", id: p.accountId } : { kind: "none" };
  if (ids.length === 0) return { kind: "none" };
  return ids.length === 1 ? { kind: "one", id: ids[0]! } : { kind: "set", ids };
}

/** Does the scope reach this account? */
export function inAccountScope(scope: AccountScope, accountId: number): boolean {
  switch (scope.kind) {
    case "all":
      return true;
    case "one":
      return scope.id === accountId;
    case "set":
      return scope.ids.includes(accountId);
    case "none":
      return false;
  }
}

/** A canonical scope as a read's parameters again: `accountId` for one, `accounts` for a set (none: an empty set). */
export function scopeParams(scope: AccountScope): { accountId?: number; accounts?: readonly number[] } {
  switch (scope.kind) {
    case "all":
      return {};
    case "one":
      return { accountId: scope.id };
    case "set":
      return { accounts: scope.ids };
    case "none":
      return { accounts: [] };
  }
}

/** Plan 326: a space as Settings keeps it. Its order is the list's (⌃1 is the first). */
export interface Space {
  /** stable: what the window remembers and an edit names */
  id: string;
  name: string;
  accounts: number[];
}

/** One per shortcut (⌃1–⌃9). */
export const SPACES_MAX = 9;
export const SPACE_NAME_MAX = 40;

/** Two names are the same space's name when they read the same, whatever their case. */
export const sameSpaceName = (a: string, b: string): boolean => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

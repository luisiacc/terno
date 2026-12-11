/**
 * Plan 326: what the window's space reaches, read from the app state alone (no imports of it: the app state's own checks
 * use these). `lib/spaces` switches and keeps them.
 */
import { inAllInbox, spacesOffered, type Space } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import type { PeopleFilter } from "@terno/core";
import { allAccountsFilter } from "./people";

/** (the spaces are the window's own slot, `spaces`, kept by their revision: a settings reply never brings an older list back) */
export type SpaceInput = { settings: Pick<AppSettings, "useSpaces"> | null; spaces: readonly Space[]; spaceId: string | null; accounts: readonly { id: number }[] };

/** The active space, when spaces are on and it has an account here; else null (every account). */
export function activeSpace(s: SpaceInput): Space | null {
  if (!s.settings?.useSpaces || s.spaceId === null) return null;
  const space = s.spaces.find((x) => x.id === s.spaceId);
  return space && spacesOffered([space], s.accounts).length ? space : null;
}

const members = new WeakMap<Space, { accounts: readonly { id: number }[]; ids: readonly number[] }>();
/**
 * The active space's accounts that exist here, in a stable array while neither changes (selectors and keys compare it),
 * or null with no space. What every "all accounts" read of the window names.
 */
export function spaceAccounts(s: SpaceInput): readonly number[] | null {
  const space = activeSpace(s);
  if (!space) return null;
  const known = members.get(space);
  if (known?.accounts === s.accounts) return known.ids;
  const have = new Set(s.accounts.map((a) => a.id));
  const ids = space.accounts.filter((id) => have.has(id)).sort((a, b) => a - b);
  members.set(space, { accounts: s.accounts, ids });
  return ids;
}

/** A read's accounts when it names none: the space's, or nothing (every account). */
export const windowAccounts = (s: SpaceInput): readonly number[] | undefined => spaceAccounts(s) ?? undefined;

/** Plan 382: a read's accounts as its params take them: the space's, or none named (every account). */
export function spaceReadParams(s: SpaceInput): { accounts?: number[] } {
  const ids = spaceAccounts(s);
  return ids ? { accounts: [...ids] } : {};
}

/**
 * Plan 382 (Neon's review, 3): People's bound for the window: a space's accounts, else the all-accounts Inbox's (plan 356),
 * as `peopleAllAccounts` reads them.
 */
export function spacePeopleFilter(s: Omit<SpaceInput, "accounts"> & { accounts: readonly { id: number; unified?: boolean }[] }): PeopleFilter {
  const ids = spaceAccounts(s);
  return ids ? { accounts: [...ids] } : allAccountsFilter(s.accounts);
}

/** The window's space as part of a list's identity ("" with none): another space is another list. */
export const spaceKey = (s: SpaceInput): string => spaceAccounts(s)?.join(",") ?? "";

/** Is this account in the window (every account with no space)? */
export function inWindow(s: SpaceInput, accountId: number): boolean {
  const ids = spaceAccounts(s);
  return ids === null || ids.includes(accountId);
}

const listed = new WeakMap<readonly { id: number }[], { ids: readonly number[]; list: readonly { id: number }[] }>();
/** The accounts the window shows, in their order: the space's, or every one (the same array while neither changes). */
export function windowAccountList<A extends { id: number }>(s: Omit<SpaceInput, "accounts"> & { accounts: readonly A[] }): readonly A[] {
  const ids = spaceAccounts(s);
  if (ids === null) return s.accounts;
  const known = listed.get(s.accounts);
  if (known?.ids === ids) return known.list as readonly A[];
  const list = s.accounts.filter((a) => ids.includes(a.id));
  listed.set(s.accounts, { ids, list });
  return list;
}

const inAll = new WeakMap<readonly { id: number }[], readonly { id: number }[]>();
/**
 * Plan 356: what People's "All accounts" holds: a space's accounts (the space names them), else those in the all-accounts
 * Inbox, as Sent and Follow-ups of every account have them (none in: none, as that Inbox). The same array while they don't
 * change.
 */
export function peopleAllAccounts<A extends { id: number; unified?: boolean }>(s: Omit<SpaceInput, "accounts"> & { accounts: readonly A[] }): readonly A[] {
  const list = windowAccountList(s);
  if (spaceAccounts(s) !== null) return list;
  let all = inAll.get(list);
  if (!all) {
    const kept = list.filter(inAllInbox);
    all = kept.length < list.length ? kept : list;
    inAll.set(list, all);
  }
  return all as readonly A[];
}

const NONE: Space[] = [];
const offered: { spaces: readonly Space[] | null; accounts: readonly { id: number }[] | null; list: Space[] } = { spaces: null, accounts: null, list: NONE };
/** The spaces a switch may go to: on, with an account here (the same array while neither changes: a selector's answer). */
export function switchableSpaces(s: Pick<SpaceInput, "settings" | "spaces" | "accounts">): Space[] {
  if (!s.settings?.useSpaces) return NONE;
  if (offered.spaces !== s.spaces || offered.accounts !== s.accounts) {
    offered.spaces = s.spaces;
    offered.accounts = s.accounts;
    offered.list = spacesOffered(s.spaces, s.accounts);
  }
  return offered.list;
}


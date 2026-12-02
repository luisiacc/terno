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
  /** what its square in the sidebar shows (one or two characters, an emoji too); absent: its name's first letter */
  mark?: string;
}

/** Plan 326: a mark is at most this many characters as a reader counts them (an emoji with its joiners is one). */
export const SPACE_MARK_MAX = 2;

const graphemes = (text: string): string[] => {
  const Segmenter = (Intl as { Segmenter?: new (l?: string, o?: { granularity: "grapheme" }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  return Segmenter ? [...new Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map((g) => g.segment) : Array.from(text);
};

/** A mark as kept: trimmed, at most SPACE_MARK_MAX characters; empty is none (the name's letter). */
export function cleanMark(mark: string): string | undefined {
  const kept = graphemes(mark.trim()).slice(0, SPACE_MARK_MAX).join("");
  return kept || undefined;
}

/** What a space's square shows: its own mark, else its name's first letter, upper case. */
export function spaceMark(space: Pick<Space, "name" | "mark">): string {
  return space.mark || (graphemes(space.name.trim())[0] ?? "").toLocaleUpperCase();
}

/** One per shortcut (⌃1–⌃9). */
export const SPACES_MAX = 9;
export const SPACE_NAME_MAX = 40;

/** Two names are the same space's name when they read the same, whatever their case. */
export const sameSpaceName = (a: string, b: string): boolean => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** Plan 326: one change to the spaces, by id (never the whole list written back: another window's change stays). */
export type SpaceEdit =
  | { kind: "create"; name: string; accounts: readonly number[] }
  | { kind: "rename"; id: string; name: string }
  /** its square's mark; empty: back to its name's letter */
  | { kind: "mark"; id: string; mark: string }
  | { kind: "accounts"; id: string; accounts: readonly number[] }
  /** the account menu's check: one account in or out, whatever else changed meanwhile */
  | { kind: "account"; id: string; accountId: number; on: boolean }
  /** an account dragged onto a space's square: into `to`, and out of `from` (the space it was dragged from; null: none) */
  | { kind: "moveAccount"; accountId: number; from: string | null; to: string }
  | { kind: "move"; id: string; to: number }
  | { kind: "delete"; id: string }
  /** Undo of a delete: the space as it was, at its place */
  | { kind: "restore"; space: Space; index: number };

export type SpaceEditError = "nameEmpty" | "nameTaken" | "tooMany" | "notFound" | "full";

/** An account dragged onto a space: whether it went into the target, and whether it left the space it came from. */
export interface SpaceMoved {
  added: boolean;
  removed: boolean;
}

/** An edit applied: the next list, the space it touched (with its place before, for a delete's Undo), and for a moveAccount what moved. */
export interface SpaceEditResult {
  spaces: Space[];
  space: Space | null;
  index: number;
  moved?: SpaceMoved;
}

/**
 * Plan 326: a change applied to the list. `live`: the accounts that exist now (others are dropped, a removed account's
 * and one a restore names that went meanwhile); `newId`: the id a created space takes. Answers the next list and the
 * space it touched (with its place before, for a delete's Undo), or the reason it can't be done.
 */
export function editSpaces(list: readonly Space[], edit: SpaceEdit, live: ReadonlySet<number>, newId: () => string): SpaceEditResult | { error: SpaceEditError } {
  const members = (ids: readonly number[]) => [...new Set(ids)].filter((id) => live.has(id)).slice(0, SPACE_ACCOUNTS_MAX);
  // (tagged: a space may be called "nameTaken")
  const named = (name: string, except: string | null): { name: string } | { error: SpaceEditError } => {
    const trimmed = name.trim().slice(0, SPACE_NAME_MAX);
    if (!trimmed) return { error: "nameEmpty" };
    return list.some((s) => s.id !== except && sameSpaceName(s.name, trimmed)) ? { error: "nameTaken" } : { name: trimmed };
  };
  const at = "id" in edit ? list.findIndex((s) => s.id === edit.id) : -1;
  if ("id" in edit && at < 0) return { error: "notFound" };
  if (edit.kind === "moveAccount") {
    const to = list.findIndex((s) => s.id === edit.to);
    if (to < 0 || (edit.from !== null && !list.some((s) => s.id === edit.from))) return { error: "notFound" };
    // a space with all the accounts it may hold takes no more: nothing moves (never out of one and into none)
    const into = list[to]!;
    if (!into.accounts.includes(edit.accountId) && into.accounts.length >= SPACE_ACCOUNTS_MAX) return { error: "full" };
    const spaces = list.map((s, i) => {
      if (i === to) return { ...s, accounts: members([...s.accounts, edit.accountId]) };
      return s.id === edit.from ? { ...s, accounts: s.accounts.filter((id) => id !== edit.accountId) } : s;
    });
    // what this move changed, as it was applied (an Undo takes back only that, never another window's edit)
    const moved = { added: !into.accounts.includes(edit.accountId) && spaces[to]!.accounts.includes(edit.accountId), removed: list.some((s) => s.id === edit.from && s.accounts.includes(edit.accountId)) };
    return { spaces, space: spaces[to]!, index: to, moved };
  }
  const replace = (space: Space) => ({ spaces: list.map((s, i) => (i === at ? space : s)), space, index: at });
  switch (edit.kind) {
    case "create": {
      if (list.length >= SPACES_MAX) return { error: "tooMany" };
      const n = named(edit.name, null);
      if ("error" in n) return n;
      const space = { id: newId(), name: n.name, accounts: members(edit.accounts) };
      return { spaces: [...list, space], space, index: list.length };
    }
    case "rename": {
      const n = named(edit.name, edit.id);
      if ("error" in n) return n;
      return replace({ ...list[at]!, name: n.name });
    }
    case "mark": {
      const { mark: _was, ...rest } = list[at]!;
      const mark = cleanMark(edit.mark);
      return replace(mark ? { ...rest, mark } : rest);
    }
    case "accounts":
      return replace({ ...list[at]!, accounts: members(edit.accounts) });
    case "account": {
      const was = list[at]!;
      // a full space takes no more (said, never dropped silently)
      if (edit.on && !was.accounts.includes(edit.accountId) && was.accounts.length >= SPACE_ACCOUNTS_MAX) return { error: "full" };
      const accounts = edit.on ? members([...was.accounts, edit.accountId]) : was.accounts.filter((id) => id !== edit.accountId);
      return replace({ ...was, accounts });
    }
    case "move": {
      const to = Math.max(0, Math.min(list.length - 1, edit.to));
      const spaces = list.filter((_, i) => i !== at);
      spaces.splice(to, 0, list[at]!);
      return { spaces, space: list[at]!, index: at };
    }
    case "delete":
      return { spaces: list.filter((_, i) => i !== at), space: list[at]!, index: at };
    case "restore": {
      if (list.some((s) => s.id === edit.space.id)) return { spaces: [...list], space: list.find((s) => s.id === edit.space.id)!, index: list.findIndex((s) => s.id === edit.space.id) };
      if (list.length >= SPACES_MAX) return { error: "tooMany" };
      // its name taken meanwhile: the restored one keeps it with a number, never two spaces of one name
      let name = edit.space.name;
      for (let n = 2; list.some((s) => sameSpaceName(s.name, name)); n++) name = `${edit.space.name.slice(0, SPACE_NAME_MAX - 3)} ${n}`;
      const mark = edit.space.mark === undefined ? undefined : cleanMark(edit.space.mark);
      const space: Space = { id: edit.space.id, name, accounts: members(edit.space.accounts), ...(mark && { mark }) };
      const spaces = [...list];
      spaces.splice(Math.max(0, Math.min(list.length, edit.index)), 0, space);
      return { spaces, space, index: spaces.indexOf(space) };
    }
  }
}

/** Plan 326: a removed account leaves every space; null when none held it. */
export function withoutAccount(list: readonly Space[], accountId: number): Space[] | null {
  if (!list.some((s) => s.accounts.includes(accountId))) return null;
  return list.map((s) => (s.accounts.includes(accountId) ? { ...s, accounts: s.accounts.filter((id) => id !== accountId) } : s));
}

/** Plan 326: the spaces as the backend kept them, numbered as favorites are: a window applies only a newer list. */
export interface SpacesSnapshot {
  spaces: Space[];
  revision: number;
}

/** Plan 326: the spaces a window may switch to: those with at least one account it has. */
export function spacesOffered(list: readonly Space[], accounts: readonly { id: number }[]): Space[] {
  const have = new Set(accounts.map((a) => a.id));
  return list.filter((s) => s.accounts.some((id) => have.has(id)));
}

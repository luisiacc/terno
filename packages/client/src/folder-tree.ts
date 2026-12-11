import type { Folder } from "@terno/core";

/**
 * Plan 68: an account's own folders as a tree of rows (the desktop's sidebar and Move to, the phone's Mailboxes and Move
 * to), built a step at a time so a huge catalog never holds a frame.
 */

/** levels of an account's own folders drawn */
const DEPTH = 8;

/** A stable merge sort, bottom up, that pauses every thousand comparisons (the caller may give the frame back). */
function* sortSteps<T>(items: T[], compare: (a: T, b: T) => number): Generator<void, T[], void> {
  let from = items;
  let to: T[] = Array.from({ length: items.length });
  let compared = 0;
  for (let width = 1; width < items.length; width *= 2) {
    for (let lo = 0; lo < items.length; lo += 2 * width) {
      const mid = Math.min(lo + width, items.length);
      const hi = Math.min(lo + 2 * width, items.length);
      let i = lo;
      let j = mid;
      let k = lo;
      while (i < mid && j < hi) {
        to[k++] = compare(from[j]!, from[i]!) < 0 ? from[j++]! : from[i++]!;
        if (++compared % 1000 === 0) yield;
      }
      while (i < mid) to[k++] = from[i++]!;
      while (j < hi) to[k++] = from[j++]!;
    }
    [from, to] = [to, from];
  }
  return from;
}

export interface FolderRow {
  /** the row's identity: its full path from the top (and its key): unique, stable as the list changes */
  id: string;
  /** null: a parent only drawn to group the folders under it (Gmail's "A/B" with no "A") */
  key: string | null;
  name: string;
  depth: number;
  /** a place to go (an IMAP \\Noselect parent or a drawn one isn't) */
  selectable: boolean;
}

/**
 * An account's folders as sidebar rows: a tree by path, each level in name order, so a folder always sits under
 * its own parent whatever order they were listed in (Codex R1: "A", "AA", "A/Z"). A parent that isn't listed is
 * drawn once (not a place to go).
 */
export function folderRows(folders: readonly Folder[], accountId: number): FolderRow[] {
  const steps = folderRowSteps(folders, accountId);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * folderRows a step at a time (Codex R14: 10,000 folders a hundred levels deep took a renderer 60 ms at once):
 * each yield a pause where the caller may give the frame back, a few hundred folders or a thousand rows apart.
 */
export function* folderRowSteps(folders: readonly Folder[], accountId: number): Generator<void, FolderRow[], void> {
  // a node's children only once it has some, and sorted only when there are two (Codex R14: a frame for 10,000
  // folders a hundred levels deep, most nodes a single child or none)
  interface Node {
    name: string;
    own?: Folder;
    children?: Map<string, Node>;
  }
  const root: Node = { name: "" };
  const byName = new Intl.Collator().compare;
  let placed = 0;
  for (const f of folders) {
    if (f.accountId !== accountId || f.path.length === 0) continue;
    if (++placed % 256 === 0) yield;
    let node = root;
    // at most DEPTH levels drawn: deeper names join the last one (Codex R11: 10,000 paths of 100 levels drew a million rows)
    const path = f.path.length > DEPTH ? [...f.path.slice(0, DEPTH - 1), f.path.slice(DEPTH - 1).join("/")] : f.path;
    path.forEach((name, i) => {
      // a folder whose shortened name is another folder's (providers cap names at 225 characters) is its own row,
      // never written over the other (Codex R4)
      const leaf = i === path.length - 1;
      let id = name;
      const children = (node.children ??= new Map());
      while (leaf && children.get(id)?.own && children.get(id)!.own!.key !== f.key) id = `${id}\u0000${f.key}`;
      let next = children.get(id);
      if (!next) children.set(id, (next = { name }));
      node = next;
    });
    node.own = f;
  }
  const rows: FolderRow[] = [];
  // depth first, each level in name order: a stack of the levels still being walked
  const stack: { entries: [string, Node][]; next: number; depth: number; at: string }[] = [];
  // a level in name order; a big one sorted a thousand comparisons a step (Codex R16: 10,000 names of 225
  // characters sharing a long prefix were 30 to 85 ms in one sort)
  function* enter(node: Node, depth: number, at: string): Generator<void, void, void> {
    if (!node.children) return;
    let entries = [...node.children.entries()];
    if (entries.length > 64) entries = yield* sortSteps(entries, ([, a], [, b]) => byName(a.name, b.name));
    else if (entries.length > 1) entries.sort(([, a], [, b]) => byName(a.name, b.name));
    stack.push({ entries, next: 0, depth, at });
  }
  yield* enter(root, 0, "");
  while (stack.length) {
    const level = stack.at(-1)!;
    if (level.next === level.entries.length) {
      stack.pop();
      continue;
    }
    const [childId, child] = level.entries[level.next++]!;
    const id = `${level.at}\u0000${childId}`;
    rows.push({ id, key: child.own?.key ?? null, name: child.name, depth: level.depth, selectable: child.own?.selectable ?? false });
    yield* enter(child, level.depth + 1, id);
    if (rows.length % 1024 === 0) yield;
  }
  return rows;
}

import { describe, expect, it } from "vitest";
import { accountScope, cleanMark, editSpaces, SPACE_ACCOUNTS_MAX, spaceMark, inAccountScope, sameSpaceName, scopeParams, SPACES_MAX, spacesOffered, withoutAccount, type Space } from "./spaces";

describe("accountScope (plan 326)", () => {
  it("is every account with neither, one with accountId alone", () => {
    expect(accountScope({})).toEqual({ kind: "all" });
    expect(accountScope({ accountId: 4 })).toEqual({ kind: "one", id: 4 });
  });

  it("makes a set canonical: unique and sorted; one member is one account", () => {
    expect(accountScope({ accounts: [3, 1, 3] })).toEqual({ kind: "set", ids: [1, 3] });
    expect(accountScope({ accounts: [2, 2] })).toEqual({ kind: "one", id: 2 });
  });

  it("is none for an empty set, never every account", () => {
    expect(accountScope({ accounts: [] })).toEqual({ kind: "none" });
  });

  it("intersects accountId with the set", () => {
    expect(accountScope({ accountId: 2, accounts: [1, 2] })).toEqual({ kind: "one", id: 2 });
    expect(accountScope({ accountId: 5, accounts: [1, 2] })).toEqual({ kind: "none" });
  });

  it("answers membership and goes back to parameters", () => {
    const set = accountScope({ accounts: [1, 2] });
    expect(inAccountScope(set, 2)).toBe(true);
    expect(inAccountScope(set, 3)).toBe(false);
    expect(inAccountScope({ kind: "none" }, 1)).toBe(false);
    expect(inAccountScope({ kind: "all" }, 9)).toBe(true);
    expect(scopeParams(set)).toEqual({ accounts: [1, 2] });
    expect(scopeParams({ kind: "none" })).toEqual({ accounts: [] });
    expect(accountScope(scopeParams({ kind: "none" }))).toEqual({ kind: "none" });
    expect(scopeParams({ kind: "one", id: 7 })).toEqual({ accountId: 7 });
  });

  it("compares names whatever their case and edges", () => {
    expect(sameSpaceName(" Work", "work ")).toBe(true);
    expect(sameSpaceName("Work", "Home")).toBe(false);
  });
});

describe("editSpaces (plan 326)", () => {
  const live = new Set([1, 2, 3]);
  let n = 0;
  const newId = () => `s${++n}`;
  const ok = (r: ReturnType<typeof editSpaces>) => {
    if ("error" in r) throw new Error(r.error);
    return r;
  };

  it("creates with a trimmed, unique name and the live accounts it names, once each", () => {
    const r = ok(editSpaces([], { kind: "create", name: "  Work ", accounts: [2, 9, 2, 1] }, live, newId));
    expect(r.space).toEqual({ id: expect.any(String), name: "Work", accounts: [2, 1] });
    expect(editSpaces(r.spaces, { kind: "create", name: "work", accounts: [] }, live, newId)).toEqual({ error: "nameTaken" });
    expect(editSpaces(r.spaces, { kind: "create", name: "   ", accounts: [] }, live, newId)).toEqual({ error: "nameEmpty" });
  });

  it("holds at most nine", () => {
    let list: Space[] = [];
    for (let i = 0; i < SPACES_MAX; i++) list = ok(editSpaces(list, { kind: "create", name: `S${i}`, accounts: [] }, live, newId)).spaces;
    expect(editSpaces(list, { kind: "create", name: "One more", accounts: [] }, live, newId)).toEqual({ error: "tooMany" });
  });

  it("renames, sets accounts, toggles one account, moves; an unknown id is refused", () => {
    const a = ok(editSpaces([], { kind: "create", name: "Work", accounts: [1] }, live, newId));
    const b = ok(editSpaces(a.spaces, { kind: "create", name: "Home", accounts: [2] }, live, newId));
    const [work, home] = b.spaces as [Space, Space];
    expect(editSpaces(b.spaces, { kind: "rename", id: work.id, name: "home" }, live, newId)).toEqual({ error: "nameTaken" });
    expect(ok(editSpaces(b.spaces, { kind: "rename", id: work.id, name: "WORK" }, live, newId)).space!.name).toBe("WORK");
    expect(ok(editSpaces(b.spaces, { kind: "accounts", id: work.id, accounts: [3, 1] }, live, newId)).space!.accounts).toEqual([3, 1]);
    expect(ok(editSpaces(b.spaces, { kind: "account", id: home.id, accountId: 3, on: true }, live, newId)).space!.accounts).toEqual([2, 3]);
    expect(ok(editSpaces(b.spaces, { kind: "account", id: home.id, accountId: 2, on: false }, live, newId)).space!.accounts).toEqual([]);
    expect(ok(editSpaces(b.spaces, { kind: "move", id: home.id, to: 0 }, live, newId)).spaces.map((s) => s.name)).toEqual(["Home", "Work"]);
    expect(editSpaces(b.spaces, { kind: "delete", id: "nope" }, live, newId)).toEqual({ error: "notFound" });
  });

  it("a delete's Undo puts the space back at its place; a name taken meanwhile gets a number; a gone account is dropped", () => {
    const a = ok(editSpaces([], { kind: "create", name: "Work", accounts: [1, 3] }, live, newId));
    const b = ok(editSpaces(a.spaces, { kind: "create", name: "Home", accounts: [2] }, live, newId));
    const removed = ok(editSpaces(b.spaces, { kind: "delete", id: b.spaces[0]!.id }, live, newId));
    expect(removed.index).toBe(0);
    const taken = ok(editSpaces(removed.spaces, { kind: "create", name: "Work", accounts: [] }, live, newId));
    const back = ok(editSpaces(taken.spaces, { kind: "restore", space: removed.space!, index: removed.index }, new Set([1, 2]), newId));
    expect(back.spaces.map((s) => s.name)).toEqual(["Work 2", "Home", "Work"]);
    expect(back.space!.accounts).toEqual([1]);
    // twice: the same space, never two
    expect(ok(editSpaces(back.spaces, { kind: "restore", space: removed.space!, index: 0 }, live, newId)).spaces).toHaveLength(3);
  });

  it("a removed account leaves every space; offered spaces have an account", () => {
    const list: Space[] = [{ id: "a", name: "Work", accounts: [1, 2] }, { id: "b", name: "Home", accounts: [3] }];
    expect(withoutAccount(list, 9)).toBeNull();
    expect(withoutAccount(list, 2)).toEqual([{ id: "a", name: "Work", accounts: [1] }, list[1]]);
    expect(spacesOffered(list, [{ id: 1 }])).toEqual([list[0]]);
  });
});

describe("a space's mark (plan 326)", () => {
  it("is its own, else its name's first letter; at most two characters, an emoji whole", () => {
    expect(spaceMark({ name: " work" })).toBe("W");
    expect(spaceMark({ name: "Ünas", mark: undefined })).toBe("Ü");
    expect(spaceMark({ name: "Work", mark: "💼" })).toBe("💼");
    expect(cleanMark("  ")).toBeUndefined();
    expect(cleanMark("ABC")).toBe("AB");
    expect(cleanMark("👩‍💻x")).toBe("👩‍💻x");
  });

  it("is set, cleared and kept by a restore", () => {
    const live = new Set([1]);
    const made = editSpaces([], { kind: "create", name: "Work", accounts: [1] }, live, () => "w");
    if ("error" in made) throw new Error(made.error);
    const marked = editSpaces(made.spaces, { kind: "mark", id: "w", mark: " 💼 " }, live, () => "x");
    if ("error" in marked) throw new Error(marked.error);
    expect(marked.space).toMatchObject({ mark: "💼" });
    const cleared = editSpaces(marked.spaces, { kind: "mark", id: "w", mark: "" }, live, () => "x");
    if ("error" in cleared) throw new Error(cleared.error);
    expect(cleared.space).not.toHaveProperty("mark");
    const gone = editSpaces(marked.spaces, { kind: "delete", id: "w" }, live, () => "x");
    if ("error" in gone) throw new Error(gone.error);
    const back = editSpaces(gone.spaces, { kind: "restore", space: gone.space!, index: 0 }, live, () => "x");
    if ("error" in back) throw new Error(back.error);
    expect(back.space).toMatchObject({ mark: "💼" });
  });
});

describe("an account dragged onto a space (plan 326)", () => {
  const list: Space[] = [{ id: "w", name: "Work", accounts: [1, 2] }, { id: "h", name: "Home", accounts: [3] }];
  const live = new Set([1, 2, 3]);
  it("goes into the space it's dropped on and out of the one it came from; from every account, only in", () => {
    const moved = editSpaces(list, { kind: "moveAccount", accountId: 2, from: "w", to: "h" }, live, () => "x");
    if ("error" in moved) throw new Error(moved.error);
    expect(moved.spaces.map((s) => s.accounts)).toEqual([[1], [3, 2]]);
    const added = editSpaces(list, { kind: "moveAccount", accountId: 1, from: null, to: "h" }, live, () => "x");
    if ("error" in added) throw new Error(added.error);
    expect(added.spaces.map((s) => s.accounts)).toEqual([[1, 2], [3, 1]]);
    expect(editSpaces(list, { kind: "moveAccount", accountId: 1, from: "gone", to: "h" }, live, () => "x")).toEqual({ error: "notFound" });
    // Codex review: a full space takes no more, and nothing leaves the space it came from
    const many = Array.from({ length: SPACE_ACCOUNTS_MAX }, (_, i) => 100 + i);
    const full: Space[] = [{ id: "w", name: "Work", accounts: [1] }, { id: "h", name: "Home", accounts: many }];
    expect(editSpaces(full, { kind: "moveAccount", accountId: 1, from: "w", to: "h" }, new Set([1, ...many]), () => "x")).toEqual({ error: "full" });
  });

  it("Astra review #3, #4: says what it changed (an Undo takes back only that); a full space refuses a check too", () => {
    const moved = editSpaces(list, { kind: "moveAccount", accountId: 2, from: "w", to: "h" }, live, () => "x");
    if ("error" in moved) throw new Error(moved.error);
    expect(moved.moved).toEqual({ added: true, removed: true });
    // already in the target (another window put it there): only the leaving is this move's
    const had: Space[] = [{ id: "w", name: "Work", accounts: [1, 2] }, { id: "h", name: "Home", accounts: [3, 2] }];
    const r = editSpaces(had, { kind: "moveAccount", accountId: 2, from: "w", to: "h" }, live, () => "x");
    if ("error" in r) throw new Error(r.error);
    expect(r.moved).toEqual({ added: false, removed: true });
    const many = Array.from({ length: SPACE_ACCOUNTS_MAX }, (_, i) => 100 + i);
    const full: Space[] = [{ id: "h", name: "Home", accounts: many }];
    expect(editSpaces(full, { kind: "account", id: "h", accountId: 1, on: true }, new Set([1, ...many]), () => "x")).toEqual({ error: "full" });
  });
});

describe("Astra review #15: a space's name is any name", () => {
  it("even one that reads like an error", () => {
    for (const name of ["nameTaken", "nameEmpty"]) {
      const r = editSpaces([], { kind: "create", name, accounts: [] }, new Set(), () => "x");
      if ("error" in r) throw new Error(r.error);
      expect(r.space?.name).toBe(name);
    }
    expect(editSpaces([{ id: "a", name: "A", accounts: [] }], { kind: "rename", id: "a", name: "nameTaken" }, new Set(), () => "x")).toMatchObject({ space: { name: "nameTaken" } });
  });
});

import { describe, expect, it } from "vitest";
import { folderRows, folderRowSteps } from "./folder-tree";

describe("an account's own folders (plan 68)", () => {
  const f = (accountId: number, key: string, path: string[], selectable = true) => ({ accountId, key, path, selectable });

  it("rows nest by path in listed order; a parent that isn't listed is drawn once, not a place to go", () => {
    const folders = [f(2, "Label_1", ["Work"]), f(2, "Label_3", ["Work", "Clients"]), f(2, "Label_9", ["Travel", "2026"]), f(2, "Label_10", ["Travel", "2027"]), f(3, "X", ["Other"]), f(2, "Lists", ["Lists"], false), f(2, "Lists/News", ["Lists", "News"])];
    expect(folderRows(folders, 2).map(({ id: _id, ...r }) => r)).toEqual([
      { key: "Lists", name: "Lists", depth: 0, selectable: false },
      { key: "Lists/News", name: "News", depth: 1, selectable: true },
      { key: null, name: "Travel", depth: 0, selectable: false },
      { key: "Label_9", name: "2026", depth: 1, selectable: true },
      { key: "Label_10", name: "2027", depth: 1, selectable: true },
      { key: "Label_1", name: "Work", depth: 0, selectable: true },
      { key: "Label_3", name: "Clients", depth: 1, selectable: true },
    ]);
  });

  it("Codex R6: every row has its own identity, also parents drawn twice under different ones (A/X/Y, B/X/Z)", () => {
    const rows = folderRows([f(2, "Label_1", ["A", "X", "Y"]), f(2, "Label_2", ["B", "X", "Z"])], 2);
    expect(rows.filter((r) => r.name === "X")).toHaveLength(2);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });

  it("Codex R11: at most eight levels drawn (deeper names join the last); 10,000 paths of 100 levels are 80,000 rows", () => {
    const deep = Array.from({ length: 100 }, (_, i) => `L${i}`);
    const rows = folderRows([f(2, "Deep", deep)], 2);
    expect(rows).toHaveLength(8);
    expect(rows.at(-1)).toMatchObject({ key: "Deep", depth: 7, name: deep.slice(7).join("/") });
    const many = Array.from({ length: 10_000 }, (_, i) => f(2, `K${i}`, Array.from({ length: 100 }, (_, j) => `S${i}-${j}`)));
    expect(folderRows(many, 2)).toHaveLength(80_000);
    // built a step at a time (its timing: account-folders.perf.test.ts), to the same rows
    const steps = folderRowSteps(many, 2);
    let r = steps.next();
    let pauses = 0;
    for (; !r.done; r = steps.next()) pauses++;
    expect(pauses).toBeGreaterThan(50);
    expect(r.value).toEqual(folderRows(many, 2));
  });

  it("Codex R16: a big level, sorted in steps, is in the same name order as a plain sort", () => {
    const names = Array.from({ length: 3000 }, (_, i) => `Carpeta ${(i * 7919) % 1000} ${["á", "a", "B", "b", "ñ", "n"][i % 6]}${i}`);
    const rows = folderRows(names.map((name, i) => f(2, `K${i}`, [name])), 2);
    expect(rows.map((r) => r.name)).toEqual([...names].sort(new Intl.Collator().compare));
  });

  it("Codex R4: two folders whose shortened names match are both rows, both places to go", () => {
    const name = "x".repeat(225);
    const rows = folderRows([f(2, `${name}a`, [name]), f(2, `${name}b`, [name])], 2);
    expect(rows.map((r) => r.key).sort()).toEqual([`${name}a`, `${name}b`]);
    expect(rows.every((r) => r.selectable)).toBe(true);
  });

  it("a folder sits under its own parent whatever order they come in (Codex R1: A, AA, A/Z)", () => {
    const rows = folderRows([f(2, "A", ["A"]), f(2, "AA", ["AA"]), f(2, "A/Z", ["A", "Z"])], 2);
    expect(rows.map((r) => [r.name, r.depth])).toEqual([["A", 0], ["Z", 1], ["AA", 0]]);
  });
});

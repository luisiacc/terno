import init from "@sqlite.org/sqlite-wasm";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { SqliteDriver } from "./connection";
import { DRIVER_CASES, runDriverConformance } from "./driver-conformance";
import { nodeSqliteDriver } from "./node-driver";
import { wasmSqliteDriver } from "./wasm-driver";

// Plan 376: the cases the phone runs on its native module, held to the two drivers that already ship.
const sqlite3 = await init();
const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const drivers: [string, SqliteDriver][] = [
  ["node:sqlite", nodeSqliteDriver],
  ["SQLite-WASM", wasmSqliteDriver(sqlite3, { images: { read: (f) => (existsSync(f) ? new Uint8Array(readFileSync(f)) : null), write: (f, b) => writeFileSync(f, b) } })],
];

describe.each(drivers)("%s", (_, driver) => {
  it.each(DRIVER_CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const dir = mkdtempSync(join(tmpdir(), "terno-driver-"));
    dirs.push(dir);
    const [result] = runDriverConformance(driver, (name) => join(dir, name), [c]);
    expect(result).toMatchObject({ name: c.name, ok: true });
    expect(result!.error).toBeUndefined();
  });
});

it("reports a failing case with its reason instead of throwing", () => {
  const failing = { name: "fails", run: () => { throw new Error("nope"); } };
  expect(runDriverConformance(nodeSqliteDriver, () => ":memory:", [failing])).toEqual([{ name: "fails", ok: false, error: "Error: nope" }]);
});

import { TurboModuleRegistry, type CodegenTypes, type TurboModule } from "react-native";

/**
 * Plan 376 §1: SQLite on the phone, by handle. Every method is synchronous and runs on the JS thread, so a function
 * registered with `createFunction` is called from inside a statement's step, where the runtime is. A value is a
 * `SqlValue` (null, number, bigint, string, Uint8Array); a row, a plain object by column name. Failures throw an `Error`
 * with node:sqlite's fields (`code: "ERR_SQLITE_ERROR"`, `errcode`, `errstr`).
 */
export interface Spec extends TurboModule {
  sourceId(): string;
  open(path: string, readonly: boolean): number;
  close(db: number): void;
  exec(db: number, sql: string): void;
  inTransaction(db: number): boolean;
  isOpen(db: number): boolean;
  prepare(db: number, sql: string): number;
  all(stmt: number, params: CodegenTypes.UnsafeMixed[]): CodegenTypes.UnsafeObject[];
  /** the first row, as an array of none or one (codegen returns objects, never undefined) */
  get(stmt: number, params: CodegenTypes.UnsafeMixed[]): CodegenTypes.UnsafeObject[];
  /** { changes, lastInsertRowid } */
  run(stmt: number, params: CodegenTypes.UnsafeMixed[]): CodegenTypes.UnsafeObject;
  finalize(stmt: number): void;
  /** `fn` returns the result (codegen types callbacks as void; the C++ side reads what it returns) */
  createFunction(db: number, name: string, arity: number, deterministic: boolean, fn: (args: CodegenTypes.UnsafeMixed[]) => void): void;
  /** sqlite3_db_status's page cache counters: [hit, miss, usedBytes] */
  cacheStatus(db: number): number[];
}

export default TurboModuleRegistry.getEnforcing<Spec>("TernoSqlite");

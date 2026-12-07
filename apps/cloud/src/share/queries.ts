/** Plan 320 §3.2: the pull's query for one cursor, a pure range on records_holds_seq (an EXPLAIN QUERY PLAN test holds it there). */
export const pullQuery = (kinds: number) =>
  `SELECT id, kind, holds, hlc, seq, expires, thread, ct FROM records WHERE holds = ? AND seq > ? AND kind IN (${Array(kinds).fill("?").join(", ")}) ORDER BY seq LIMIT ?`;

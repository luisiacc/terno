// Only the local console publishes. Keep the existing feed IDs, revisions and SQLite layout.
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

const feed = "json_extract(payload, '$.kind') = 'roster'";
const valid = (ok) => {
  if (!ok) throw new Error("unavailable");
};

export function publications(file, now = Date.now) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=3000;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS offers (id TEXT PRIMARY KEY, revision INTEGER, expires INTEGER, payload TEXT);`);

  // Older databases can also hold unrelated records. Only manage feed rows.
  const purge = db.prepare(`DELETE FROM offers WHERE expires <= ? AND ${feed}`);
  const find = db.prepare(`SELECT revision, expires, payload FROM offers WHERE id=? AND ${feed}`);
  const count = db.prepare(`SELECT COUNT(*) AS n FROM offers WHERE ${feed}`);
  const remove = db.prepare(`DELETE FROM offers WHERE id=? AND ${feed}`);

  function transaction(run) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const at = now();
      purge.run(at);
      const result = run(at);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return {
    close: () => db.close(),
    purge: () => purge.run(now()),
    publish({ kind, ics }, expires, replace, receipt) {
      valid(kind === "roster" && typeof ics === "string" && Buffer.byteLength(ics) <= 1024 * 1024 &&
        ics.startsWith("BEGIN:VCALENDAR\r\n") && !/(?:^|\n)(?:ATTENDEE|ORGANIZER|URL|DESCRIPTION|LOCATION|ATTACH|CONTACT|BEGIN:VALARM)\b/i.test(ics.replace(/\r?\n[ \t]/g, "")));
      return transaction((at) => {
        valid(Number.isSafeInteger(expires) && expires > at && expires <= at + 90 * 86400000);
        const id = replace ? replace.id : randomUUID();
        const payload = JSON.stringify({ kind, ics });
        let revision = 1;
        if (replace) {
          const current = find.get(id);
          valid(current && current.revision === replace.revision);
          revision = current.revision + 1;
          db.prepare("UPDATE offers SET revision=?, expires=?, payload=? WHERE id=?").run(revision, expires, payload, id);
        } else {
          valid(count.get().n < 64);
          db.prepare("INSERT INTO offers VALUES(?,?,?,?)").run(id, revision, expires, payload);
        }
        const result = { id, revision, expires };
        receipt?.(result);
        return result;
      });
    },
    revoke: (id) => remove.run(id).changes,
    roster(id) {
      const row = find.get(id);
      valid(row && row.expires > now());
      return JSON.parse(row.payload).ics;
    },
  };
}

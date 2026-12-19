// One independently hosted database per organizer. Only the local console can publish or confirm.
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

const day = 86400000;
const valid = (ok) => {
  if (!ok) throw new Error("unavailable");
};
const overlap = (a, b) => a.startMs < b.endMs && b.startMs < a.endMs;

export function publications(file, now = Date.now) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=3000;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS offers (id TEXT PRIMARY KEY, revision INTEGER, expires INTEGER, payload TEXT);
    CREATE TABLE IF NOT EXISTS claims (request TEXT UNIQUE, secret TEXT PRIMARY KEY, offer TEXT REFERENCES offers(id) ON DELETE CASCADE,
      starts INTEGER, ends INTEGER, contact TEXT, confirmed INTEGER, version INTEGER, pendingUntil INTEGER);
    CREATE INDEX IF NOT EXISTS reserved ON claims(starts,ends);`);
  function transaction(run) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const at = now();
      db.prepare("DELETE FROM offers WHERE expires <= ?").run(at);
      db.prepare("DELETE FROM claims WHERE (confirmed=0 AND pendingUntil<=?) OR ends<=?").run(at, at);
      db.exec("DELETE FROM offers WHERE payload IS NULL AND NOT EXISTS (SELECT 1 FROM claims WHERE offer=offers.id)");
      const result = run(at);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function offer(id) {
    const row = db.prepare("SELECT * FROM offers WHERE id=? AND payload IS NOT NULL").get(id);
    valid(row);
    return { ...JSON.parse(row.payload), revision: row.revision, expires: row.expires };
  }
  function openSlots(plan, at, secret = "") {
    const busy = db.prepare("SELECT starts AS startMs, ends AS endMs FROM claims WHERE ends>? AND secret<>?").all(at, secret);
    return plan.slots.filter((slot) => slot.startMs > at && !busy.some((b) => overlap(slot, b)));
  }
  function own(id, secret, version) {
    const row = db.prepare("SELECT * FROM claims WHERE offer=? AND secret=?").get(id, secret);
    valid(row && (version === undefined || version === row.version));
    return row;
  }
  return {
    close: () => db.close(),
    purge: () => transaction(() => {}),
    publish(input, expires, replace, receipt) {
      return transaction((at) => {
        valid(Number.isSafeInteger(expires) && expires > at && expires <= at + 90 * day);
        const id = replace?.id ?? randomUUID();
        const rev = replace ? offer(id).revision : 0;
        valid(!replace || rev === replace.revision);
        let payload;
        if (input.kind === "roster") {
          valid(typeof input.ics === "string" && Buffer.byteLength(input.ics) <= 1024 * 1024 &&
            input.ics.startsWith("BEGIN:VCALENDAR\r\n") && !/(?:^|\n)(?:ATTENDEE|ORGANIZER|URL|DESCRIPTION|LOCATION|ATTACH|CONTACT|BEGIN:VALARM)\b/i.test(input.ics.replace(/\r?\n[ \t]/g, "")));
          payload = { kind: "roster", ics: input.ics };
        } else {
          valid(input.kind === "slots" && typeof input.zone === "string" && Array.isArray(input.slots) && input.slots.length <= 64);
          new Intl.DateTimeFormat("en", { timeZone: input.zone });
          const slots = input.slots.map(({ startMs, endMs }) => {
            valid(Number.isSafeInteger(startMs) && Number.isSafeInteger(endMs) && startMs > at && endMs <= expires &&
              endMs > startMs && endMs - startMs <= day);
            return { startMs, endMs };
          });
          valid(new Set(slots.map((s) => s.startMs)).size === slots.length);
          payload = { kind: "slots", slots, zone: input.zone };
        }
        if (replace) {
          valid(offer(id).kind === payload.kind);
          valid(!db.prepare("SELECT 1 FROM claims WHERE offer=? AND ends>?").get(id, expires));
        }
        else valid(db.prepare("SELECT COUNT(*) AS n FROM offers").get().n < 64);
        db.prepare(`INSERT INTO offers VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET
          revision=excluded.revision, expires=excluded.expires, payload=excluded.payload`).run(id, rev + 1, expires, JSON.stringify(payload));
        const result = { id, revision: rev + 1, expires };
        receipt?.(result);
        return result;
      });
    },
    revoke(id) {
      return transaction((at) => {
        // Retire the public link immediately. The organizer can still release confirmed time.
        db.prepare("DELETE FROM claims WHERE offer=? AND (confirmed=0 OR ends<=?)").run(id, at);
        const { last } = db.prepare("SELECT MAX(ends) AS last FROM claims WHERE offer=?").get(id);
        if (!last) return db.prepare("DELETE FROM offers WHERE id=?").run(id).changes;
        return db.prepare("UPDATE offers SET payload=NULL, expires=? WHERE id=? AND payload IS NOT NULL").run(last, id).changes;
      });
    },
    roster(id) {
      return transaction(() => {
        const plan = offer(id);
        valid(plan.kind === "roster");
        return plan.ics;
      });
    },
    requests(id) {
      return transaction(() => db.prepare("SELECT request, starts, ends, contact, confirmed, version FROM claims WHERE offer=? ORDER BY starts").all(id));
    },
    decide(id, request, version, confirm) {
      return transaction((at) => {
        const row = db.prepare("SELECT * FROM claims WHERE request=? AND offer=? AND version=?").get(request, id, version);
        valid(row);
        if (!confirm) return db.prepare("DELETE FROM claims WHERE secret=?").run(row.secret).changes;
        valid(row.starts > at && offer(id).slots.some((s) => s.startMs === row.starts && s.endMs === row.ends));
        db.prepare("UPDATE claims SET confirmed=1, version=version+1 WHERE secret=?").run(row.secret);
        return true;
      });
    },
    visitor({ id, action, revision, startMs, contact, secret, version }) {
      return transaction((at) => {
        const plan = offer(id);
        valid(plan.kind === "slots");
        const prior = secret ? own(id, secret, version) : undefined;
        if (action === "view") {
          const booking = prior && { startMs: prior.starts, endMs: prior.ends, confirmed: !!prior.confirmed, version: prior.version };
          return { revision: plan.revision, zone: plan.zone, expires: plan.expires, slots: openSlots(plan, at, secret), booking };
        }
        valid(!prior || version === prior.version);
        if (action === "cancel") {
          valid(prior);
          db.prepare("DELETE FROM claims WHERE secret=?").run(secret);
          return { cancelled: true };
        }
        valid(action === "request" && revision === plan.revision);
        const slot = openSlots(plan, at, secret).find((s) => s.startMs === startMs);
        valid(slot);
        const until = Math.min(at + day, slot.startMs);
        if (prior) {
          valid(prior.starts > at);
          db.prepare("UPDATE claims SET starts=?,ends=?,confirmed=0,version=version+1,pendingUntil=? WHERE secret=?").run(slot.startMs, slot.endMs, until, secret);
          return { secret };
        }
        valid(typeof contact === "string" && contact.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact));
        const key = randomUUID();
        db.prepare("INSERT INTO claims VALUES(?,?,?,?,?,?,0,1,?)").run(randomUUID(), key, id, slot.startMs, slot.endMs, contact, until);
        return { secret: key };
      });
    },
  };
}

/**
 * Plan 321 §5: one forward home per mail account, by its address-only token, in clear for take-over. Only the home
 * sends; it confirms after a settled sync pass (`home_seen_at`, never throttled, and its sent-through time); another
 * member takes it over only once it hasn't confirmed for a day, released it, or was removed, and then waits for
 * `activeAfter`: at once after the home's own release, else its last confirmation plus an hour. The deadline and the
 * home replaced are kept with the assignment (`active_after`, `previous`): a take resent after its answer was lost, a
 * confirmation and a pull all say the same deadline, so two Macs never both send inside the old home's hour. Every change
 * to a row stamps it with the next revision (`homes_rev`, rising across epochs), so a device can tell an older view
 * from a newer one (the final review's G1).
 */
import { HOME_HOLD_MS, HOME_STALE_MS, type HomesSetRequest, type HomeView } from "@terno/cloud-protocol";
import { Refusal } from "../http";
import { b64, blob, isMember, ok, requireEpoch, requireMember, type Core, type ShareCall, type ShareReply } from "./core";

interface HomeRow extends Record<string, SqlStorageValue> {
  token: ArrayBuffer;
  install_id: string | null;
  released: number;
  home_seen_at: number | null;
  sent_through: number | null;
  active_after: number;
  previous: string | null;
  rev: number;
}

/** the home a take or move replaced, as `homes/set` answers it */
type Previous = { installId: string; homeSeenAt: number | null; sentThrough: number | null; released: boolean };

const COLUMNS = "token, install_id, released, home_seen_at, sent_through, active_after, previous, rev";

/**
 * The next home revision: one counter for every row (a row made again after a re-key still orders after), never below
 * the object's clock, so an object made again after `share_gone` orders after anything a device heard from the last.
 */
function nextRev(core: Core): number {
  const rev = Math.max(core.meta.num("homes_rev") + 1, core.now());
  core.meta.set("homes_rev", rev);
  return rev;
}

const rowOf = (core: Core, token: ArrayBuffer): HomeRow | undefined => core.sql.exec<HomeRow>(`SELECT ${COLUMNS} FROM homes WHERE token = ?`, token).toArray()[0];

const viewOf = (token: string, row: HomeRow | undefined, now: number): HomeView => ({
  token,
  installId: row?.install_id ?? null,
  released: row ? row.released === 1 : false,
  homeSeenAt: row?.home_seen_at ?? null,
  sentThrough: row?.sent_through ?? null,
  activeAfter: row?.active_after ?? now,
  ...(row && { rev: row.rev }),
});

/** the stored `previous`, checked as the object reads its own JSON: anything else reads as none */
function previousOf(row: HomeRow | undefined): Previous | null {
  if (!row?.previous) return null;
  try {
    const p = JSON.parse(row.previous) as Partial<Previous>;
    const at = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);
    return typeof p.installId === "string" ? { installId: p.installId, homeSeenAt: at(p.homeSeenAt), sentThrough: at(p.sentThrough), released: p.released === true } : null;
  } catch {
    return null;
  }
}

/** a pull's homes: those of the address tokens it names (each a primary-key read) */
export function homeViews(core: Core, tokens: string[]): HomeView[] {
  return tokens.flatMap((t) => {
    const row = rowOf(core, blob(t));
    return row ? [viewOf(t, row, core.now())] : [];
  });
}

/** when a home a member holds may be taken over: a day after its last confirmation (now if released or removed) */
function takeableAt(core: Core, row: HomeRow): number {
  if (row.released === 1 || row.install_id === null || !isMember(core, row.install_id) || row.home_seen_at === null) return 0;
  return row.home_seen_at + HOME_STALE_MS;
}

/**
 * Signed. A confirm, move or release from a device that isn't the home changes nothing and answers with the home as it
 * is (the device then sees it isn't the home and stops sending). Every answer's `activeAfter` is the home's own, as stored.
 */
export function setHome(core: Core, call: ShareCall): ShareReply {
  const body = call.body as HomesSetRequest;
  requireMember(core, call.installId);
  requireEpoch(core, body.epoch);
  const now = core.now();
  const token = blob(body.token);
  const row = rowOf(core, token);
  const me = call.installId;
  const isHome = row !== undefined && row.install_id === me && row.released === 0;
  const answer = (previous: Previous | null) => {
    const home = viewOf(body.token, rowOf(core, token), now);
    return ok(core, { home, previous, activeAfter: home.activeAfter });
  };
  switch (body.op) {
    case "confirm":
      if (isHome) core.sql.exec("UPDATE homes SET home_seen_at = ?, sent_through = ?, rev = ? WHERE token = ?", now, body.sentThrough, nextRev(core), token);
      return answer(null);
    case "release":
      // the home's own signed release: a new home may send at once
      if (isHome) core.sql.exec("UPDATE homes SET released = 1, home_seen_at = ?, rev = ? WHERE token = ?", now, nextRev(core), token);
      return answer(null);
    case "move": {
      if (!isHome) return answer(null);
      if (!isMember(core, body.to)) throw new Refusal("bad_request", 400);
      // a hand-over is the old home's own release, so the new one sends at once; the hand-over counts as its contact
      const previous: Previous = { installId: me, homeSeenAt: now, sentThrough: row!.sent_through, released: true };
      core.sql.exec("UPDATE homes SET install_id = ?, released = 0, home_seen_at = ?, active_after = ?, previous = ?, rev = ? WHERE token = ?", body.to, now, now, JSON.stringify(previous), nextRev(core), token);
      return answer(previous);
    }
    case "take": {
      if (!row) {
        // the first home, or one whose row went with an epoch change: held until that home's hour has run out
        const activeAfter = Math.max(now, core.meta.num("homes_hold_until"));
        core.sql.exec("INSERT INTO homes (token, install_id, released, home_seen_at, sent_through, active_after, previous, rev) VALUES (?, ?, 0, ?, NULL, ?, NULL, ?)", token, me, now, activeAfter, nextRev(core));
        return answer(null);
      }
      if (isHome) {
        // a resend whose answer was lost: the deadline and the home replaced as the first take set them
        core.sql.exec("UPDATE homes SET home_seen_at = ?, rev = ? WHERE token = ?", now, nextRev(core), token);
        return answer(previousOf(row));
      }
      const at = takeableAt(core, row);
      // named another home than the one there now, or the home is still confirming
      if (body.replaces !== row.install_id || at > now) throw new Refusal("home_active", 409, Math.max(at, now));
      const activeAfter = row.released === 1 ? now : Math.max(now, (row.home_seen_at ?? 0) + HOME_HOLD_MS);
      const previous: Previous | null = row.install_id === null ? null : { installId: row.install_id, homeSeenAt: row.home_seen_at, sentThrough: row.sent_through, released: row.released === 1 };
      core.sql.exec(
        "UPDATE homes SET install_id = ?, released = 0, home_seen_at = ?, sent_through = NULL, active_after = ?, previous = ?, rev = ? WHERE token = ?",
        me,
        now,
        activeAfter,
        previous === null ? null : JSON.stringify(previous),
        nextRev(core),
        token,
      );
      return answer(previous);
    }
  }
}

/** Signing out with unpairing: the device's homes are released, as its own release (its sends end with it). */
export function releaseHomesOf(core: Core, installId: string): void {
  const tokens = core.sql.exec<{ token: ArrayBuffer }>("SELECT token FROM homes WHERE install_id = ? AND released = 0", installId).toArray();
  for (const { token } of tokens) core.sql.exec("UPDATE homes SET released = 1, home_seen_at = ?, rev = ? WHERE token = ?", core.now(), nextRev(core), token);
}

/**
 * An epoch change re-keys `homes`: each old token the starter maps moves to its new one; the rest are deleted, and
 * `homes_hold_until` keeps the latest deleted home's last confirmation plus an hour, before which a new home holds.
 */
export function rekeyHomes(core: Core, map: { from: string; to: string }[]): void {
  const to = new Map(map.map((m) => [m.from, m.to]));
  const rows = core.sql.exec<HomeRow>(`SELECT ${COLUMNS} FROM homes`).toArray();
  core.sql.exec("DELETE FROM homes");
  let hold = core.meta.num("homes_hold_until");
  for (const row of rows) {
    const next = to.get(b64(row.token));
    if (next !== undefined) {
      core.sql.exec(
        `INSERT INTO homes (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(token) DO NOTHING`,
        blob(next),
        row.install_id,
        row.released,
        row.home_seen_at,
        row.sent_through,
        row.active_after,
        row.previous,
        row.rev,
      );
    } else if (row.install_id !== null && row.released === 0) hold = Math.max(hold, (row.home_seen_at ?? 0) + HOME_HOLD_MS);
  }
  core.meta.set("homes_hold_until", hold);
}

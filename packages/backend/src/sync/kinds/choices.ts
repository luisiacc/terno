import { addressKey, DATED_MUTE_PAIRS_MAX, DATED_MUTES_MAX, NOT_NEWSLETTERS_MAX, PERSON_RULES_MAX, SHOWN_SENDERS_MAX } from "@terno/core";
import type { MailStore, SyncRecord } from "@terno/store";
import { parseHlc } from "@terno/cloud-protocol";
import type { DatedMutes } from "../../dated-mutes";
import type { NotNewsletters } from "../../not-newsletters";
import { dismissOffer, OFFER_KEY_MAX } from "../../offer-dismissals";
import type { PersonRules } from "../../person-rules";
import type { ShownSenders } from "../../shown-senders";
import { InvalidRecord, type FirstJoinContext, type KindAdapter, type LocalValue, type RemoteChange, type SettleContext } from "../kinds";
import { retain } from "./bounded";
import {
  addressFor,
  kindKey,
  MUTE,
  MUTE_PAIR,
  NOT_NEWSLETTER,
  OFFER_DISMISSED,
  pairKeyOf,
  PERSON,
  readDismissed,
  readOn,
  readPerson,
  readSenderVis,
  SENDER_VIS,
  senderKey,
  type DismissedValue,
  type OnValue,
  type PersonValue,
  type SenderVisValue,
} from "./choices-values";

/**
 * Plan 348's per-sender and per-choice records (§1): `senderVis`, `mute`, `mutePair`, `person`, `notNewsletter`,
 * `offerDismissed`. Each is applied through the command the UI uses, in remote mode (validation kept; a remote mute skips
 * the "you've written to them" check; nothing pushed back). Their first join is one union over all six (`joinKind`):
 * per value, the newest by when it was set; past one of the app's limits, the account's values and this Mac's newest are
 * kept, and Devices says how many of this Mac's older ones weren't added.
 */

/** the family they seed and first-join in, with the rest of plan 348's account-wide settings */
export const SETTINGS_FAMILY = "settings";

export interface ChoicesDeps {
  readonly store: MailStore;
  readonly mutes: DatedMutes;
  readonly shown: ShownSenders;
  readonly personRules: PersonRules;
  readonly notNewsletters: NotNewsletters;
  /** a filter offer was dismissed from another device: the offers are read again */
  offersChanged?(): void;
}

const KINDS = [SENDER_VIS, MUTE, MUTE_PAIR, PERSON, NOT_NEWSLETTER, OFFER_DISMISSED] as const;
type ChoiceKind = (typeof KINDS)[number];

/**
 * The app's own limits a union must fit (plan 348 §5), each named as Devices words it (`devices.notAdded.<name>`): a muted
 * sender and a muted kind share one list.
 */
const LIMITS = { mute: DATED_MUTES_MAX, shown: SHOWN_SENDERS_MAX, mutePair: DATED_MUTE_PAIRS_MAX, person: PERSON_RULES_MAX, notNewsletter: NOT_NEWSLETTERS_MAX } as const;
type Limit = keyof typeof LIMITS;

/** the list a value takes a place in here (null: none, a clear) */
function limitOf(kind: ChoiceKind, value: string): Limit | null {
  switch (kind) {
    case SENDER_VIS: {
      const v = readSenderVis(value)?.vis;
      return v === "muted" ? "mute" : v === "shown" ? "shown" : null;
    }
    case MUTE:
      return readOn(value)?.on ? "mute" : null;
    case MUTE_PAIR:
      return readOn(value)?.on ? "mutePair" : null;
    case PERSON: {
      const r = readPerson(value)?.rule;
      return r && r !== "none" ? "person" : null;
    }
    case NOT_NEWSLETTER:
      return readOn(value)?.on ? "notNewsletter" : null;
    default:
      return null;
  }
}

/** when a value was set: its own `at` (a seed's clock is when it was seeded, not set), else its clock's wall time */
function setAt(value: string, hlc?: string): number {
  try {
    const v = JSON.parse(value) as { at?: unknown; unmutedAt?: unknown } | null;
    const at = typeof v?.at === "number" && v.at > 0 ? v.at : typeof v?.unmutedAt === "number" ? v.unmutedAt : null;
    if (at !== null) return at;
  } catch {
    // unreadable: its clock says
  }
  return hlc ? (parseHlc(hlc)?.wall ?? 0) : 0;
}

/** a value that takes nothing away from a list: applied before additions in a page */
function isClear(kind: ChoiceKind, v: unknown): boolean {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  if (kind === SENDER_VIS) return o.vis === "none";
  if (kind === PERSON) return o.rule === "none";
  if (kind === OFFER_DISMISSED) return false;
  return o.on === false;
}

/** each kind's reading of another device's value (null: one this build can't apply) */
const READ: Record<ChoiceKind, (value: string) => unknown> = {
  [SENDER_VIS]: readSenderVis,
  [MUTE]: readOn,
  [MUTE_PAIR]: readOn,
  [PERSON]: readPerson,
  [NOT_NEWSLETTER]: readOn,
  [OFFER_DISMISSED]: readDismissed,
};

/** the clear a value is dropped with at a first join (this Mac's own, never added to the account) */
const CLEARS: Record<ChoiceKind, unknown> = {
  [SENDER_VIS]: { vis: "none", at: 0 } satisfies SenderVisValue,
  [MUTE]: { on: false, at: 0 } satisfies OnValue,
  [MUTE_PAIR]: { on: false, at: 0 } satisfies OnValue,
  [PERSON]: { rule: "none", at: 0 } satisfies PersonValue,
  [NOT_NEWSLETTER]: { on: false, at: 0 } satisfies OnValue,
  [OFFER_DISMISSED]: null,
};

export function choicesKinds(d: ChoicesDeps): KindAdapter[] {
  /** another device's value, through the UI's command in remote mode; one this build can't apply throws (logged by kind) */
  async function apply(kind: ChoiceKind, key: string, value: string): Promise<void> {
    // i18n-ignore: logged by kind only, never shown
    const bad = () => new InvalidRecord(`not a ${kind} value`);
    switch (kind) {
      case SENDER_VIS: {
        const v = readSenderVis(value);
        const sender = senderKey(key);
        if (!v || !sender) throw bad();
        // the unmute's time first: mail from before it stays unread here too, whatever else this says
        if (v.unmutedAt !== undefined) await d.mutes.noteUnmuted(sender, v.unmutedAt);
        if (v.vis === "muted") await d.mutes.mute({ on: "sender", key: sender, name: v.name ?? "", at: v.at }, { remote: true });
        else if (v.vis === "shown") await d.shown.show({ email: addressFor(sender, v.email), name: v.name ?? "", at: v.at }, { remote: true });
        else {
          await d.mutes.unmute("sender", sender, { remote: true });
          await d.shown.stop({ email: sender }, { remote: true });
        }
        return;
      }
      case MUTE:
      case MUTE_PAIR: {
        const v = readOn(value);
        const k = kind === MUTE ? kindKey(key) : pairKeyOf(key);
        if (!v || !k) throw bad();
        const on = kind === MUTE ? "kind" : "pair";
        if (v.on) await d.mutes.mute({ on, key: k, name: kind === MUTE ? "" : (v.name ?? ""), at: v.at }, { remote: true });
        else await d.mutes.unmute(on, k, { remote: true });
        return;
      }
      case PERSON: {
        const v = readPerson(value);
        const sender = senderKey(key);
        if (!v || !sender) throw bad();
        if (v.rule === "none") await d.personRules.remove({ email: sender }, { remote: true });
        else await d.personRules.set({ email: addressFor(sender, v.email), name: v.name ?? "", person: v.rule === "person" }, { remote: { at: v.at } });
        return;
      }
      case NOT_NEWSLETTER: {
        const v = readOn(value);
        const sender = senderKey(key);
        if (!v || !sender) throw bad();
        // when it was set there (G10): the list's oldest go first, the same ones on every device
        if (v.on) await d.notNewsletters.add({ senders: [{ email: addressFor(sender, v.email), name: v.name ?? "", at: v.at }] }, { remote: true });
        else await d.notNewsletters.again({ email: sender }, { remote: true });
        return;
      }
      case OFFER_DISMISSED: {
        const v = readDismissed(value);
        if (!v || key.length > OFFER_KEY_MAX) throw bad();
        await dismissOffer({ store: d.store }, key, v.at, { remote: true });
        d.offersChanged?.();
        return;
      }
    }
  }

  /** this Mac's values of a kind, by stable key (each list is bounded: a few hundred at most) */
  async function local(kind: ChoiceKind): Promise<Map<string, unknown>> {
    const out = new Map<string, unknown>();
    switch (kind) {
      case SENDER_VIS: {
        const [mutes, shown, unmuted] = await Promise.all([d.mutes.list(), d.shown.list(), d.mutes.unmutedAt()]);
        for (const m of mutes) if (m.on === "sender") out.set(m.key, { vis: "muted", name: m.name, at: m.at } satisfies SenderVisValue);
        for (const s of shown) out.set(s.key, { vis: "shown", email: s.email, name: s.name, at: s.at } satisfies SenderVisValue);
        for (const [key, unmutedAt] of unmuted) {
          if (!senderKey(key)) continue;
          const v = out.get(key) as SenderVisValue | undefined;
          out.set(key, v ? { ...v, unmutedAt } : ({ vis: "none", at: unmutedAt, unmutedAt } satisfies SenderVisValue));
        }
        return out;
      }
      case MUTE:
      case MUTE_PAIR:
        for (const m of await d.mutes.list()) {
          if (kind === MUTE && m.on === "kind") out.set(m.key, { on: true, at: m.at } satisfies OnValue);
          if (kind === MUTE_PAIR && m.on === "pair") out.set(m.key, { on: true, name: m.name, at: m.at } satisfies OnValue);
        }
        return out;
      case PERSON:
        for (const r of await d.personRules.list()) out.set(r.key, { rule: r.person ? "person" : "notPerson", email: r.email, name: r.name, at: r.at } satisfies PersonValue);
        return out;
      case NOT_NEWSLETTER:
        for (const e of await d.notNewsletters.read()) {
          const key = senderKey(addressKey(e.email));
          if (key) out.set(key, { on: true, email: e.email, name: e.name, at: e.at } satisfies OnValue);
        }
        return out;
      case OFFER_DISMISSED:
        for (const r of await d.store.learning.dismissed()) if (r.key.length <= OFFER_KEY_MAX) out.set(r.key, { dismissed: true, at: r.at } satisfies DismissedValue);
        return out;
    }
  }

  async function localValues(kind: ChoiceKind, after: string | null, limit: number): Promise<LocalValue[]> {
    return [...(await local(kind)).entries()]
      .filter(([key]) => after === null || key > after)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .slice(0, limit)
      .map(([key, value]) => ({ key, value: JSON.stringify(value) }));
  }

  /** a member of one of the app's lists, by its kind and key (a muted sender and a muted kind share one) */
  type Held = { kind: ChoiceKind; key: string; value: string; at: number };
  const memberKey = (kind: string, key: string) => `${kind}\u0000${key}`;

  /** this Mac's members of each list now */
  async function localMembers(): Promise<Map<Limit, Map<string, Held>>> {
    const out = new Map<Limit, Map<string, Held>>(Object.keys(LIMITS).map((l) => [l as Limit, new Map()]));
    for (const kind of KINDS) {
      for (const [key, v] of await local(kind)) {
        const value = JSON.stringify(v);
        const limit = limitOf(kind, value);
        if (limit) out.get(limit)!.set(memberKey(kind, key), { kind, key, value, at: setAt(value) });
      }
    }
    return out;
  }

  /**
   * Plan 348 §5 (the code review's A5, G7, G10): each list keeps the same members on every device, the newest by when each
   * was set (`retain`), from the account's winning records and what this Mac has that no record names yet. What isn't kept
   * is cleared here (never pushed); what is and isn't here yet is applied, once the room is made.
   */
  async function settle(ctx: SettleContext): Promise<void> {
    const mine = await localMembers();
    const records = new Map<string, Held>();
    const members = new Map<Limit, Held[]>(Object.keys(LIMITS).map((l) => [l as Limit, []]));
    for (const kind of KINDS) {
      for await (const r of ctx.records(kind)) {
        // a value this build can't read names nothing here: this Mac's own of it stays as it is
        if (!r.deleted && READ[kind](r.value) === null) continue;
        const h = { kind, key: r.key, value: r.deleted ? "null" : r.value, at: setAt(r.value, r.hlc) };
        records.set(memberKey(kind, r.key), h);
        const limit = r.deleted ? null : limitOf(kind, r.value);
        if (limit) members.get(limit)!.push(h);
      }
    }
    const adds: Held[] = [];
    const clears = new Map<string, Held>();
    for (const [limit, max] of Object.entries(LIMITS) as [Limit, number][]) {
      const here = mine.get(limit)!;
      const all = [...members.get(limit)!, ...[...here.entries()].filter(([k]) => !records.has(k)).map(([, h]) => h)];
      const { kept } = retain(all.map((h) => ({ ...h, key: memberKey(h.kind, h.key), held: h })), max);
      const keep = new Set(kept.map((m) => m.key));
      // here and not kept: the oldest past the limit, or a record that says otherwise now (a mute that became a Show)
      for (const [k, h] of here) if (!keep.has(k)) clears.set(k, h);
      for (const m of kept) if (!here.has(m.key) && records.has(m.key)) adds.push(m.held);
    }
    for (const h of clears.values()) await apply(h.kind, h.key, JSON.stringify(CLEARS[h.kind]));
    for (const h of adds) await apply(h.kind, h.key, h.value);
  }

  /**
   * §3, §5: the six kinds' first join as one union (a muted sender and a muted kind share a list). Per value, the newer by
   * when it was set wins: the account's is applied here, this Mac's is pushed. Each list keeps what every device will
   * once this Mac's are there (`retain`, the newest by when each was set, whoever's): this Mac's that don't make it are
   * taken off here first, never pushed, and counted; the rest of the list settles after the join (`settle`).
   */
  async function joinAll(ctx: FirstJoinContext): Promise<void> {
    type Win = { kind: ChoiceKind; key: string; value: string; at: number; own: boolean; extra: boolean; record?: SyncRecord };
    const wins: Win[] = [];
    for (const kind of KINDS) {
      // this Mac's values as the join's snapshot kept them (a resumed join never reads what it already changed, G11)
      const own = ctx.own(kind) ?? new Map([...(await local(kind))].map(([key, v]) => [key, JSON.stringify(v)]));
      for (const [key, value] of own) ctx.keep(kind, key, value);
      const seen = new Set<string>();
      for await (const r of ctx.accountRecords(kind)) {
        seen.add(r.key);
        if (r.deleted) continue;
        const mine = own.get(r.key);
        const theirs = setAt(r.value, r.hlc);
        if (mine !== undefined && mine !== r.value && setAt(mine) > theirs) wins.push({ kind, key: r.key, value: mine, at: setAt(mine), own: true, extra: false });
        else wins.push({ kind, key: r.key, value: r.value, at: theirs, own: false, extra: false, record: r });
      }
      for (const [key, value] of own) if (!seen.has(key)) wins.push({ kind, key, value, at: setAt(value), own: true, extra: true });
    }
    // what each list keeps once this Mac's go up: this Mac's that don't make it stay here no longer and go nowhere
    const dropped = new Set<Win>();
    for (const [limit, max] of Object.entries(LIMITS) as [Limit, number][]) {
      const { left } = retain(wins.filter((w) => limitOf(w.kind, w.value) === limit).map((w) => ({ key: memberKey(w.kind, w.key), at: w.at, w })), max);
      const mineLeft = left.filter((m) => m.w.own);
      for (const m of mineLeft) dropped.add(m.w);
      const extras = mineLeft.filter((m) => m.w.extra).length;
      if (extras) ctx.notAdded(limit, extras);
    }
    for (const w of dropped) if (w.extra) await apply(w.kind, w.key, JSON.stringify(CLEARS[w.kind]));
    // the account's values in no list (clears, an unmute's time, dismissed offers) apply now; the lists settle after the
    // join, against the account's records and this Mac's contributions together
    for (const w of wins) if (!w.own && limitOf(w.kind, w.value) === null) await ctx.apply(w.record!);
    for (const w of wins) if (w.own && !dropped.has(w)) await ctx.contribute(w.kind, w.key, JSON.parse(w.value));
  }

  return KINDS.map(
    (kind): KindAdapter => ({
      kind,
      family: SETTINGS_FAMILY,
      // each value is the whole choice: a mute after an unmute never keeps the unmute's time (plan 321's code review, A9)
      whole: true,
      isClear: (v) => isClear(kind, v),
      applyRemote: (c: RemoteChange) => (c.deleted ? Promise.resolve() : apply(kind, c.key, c.value)),
      localValues: (after, limit) => localValues(kind, after, limit),
      // a clear is a default, except a sender's unmute time (their mail from before it stays unread)
      differsFromDefault: (_key, value) => {
        try {
          const v = JSON.parse(value) as unknown;
          return !isClear(kind, v) || (kind === SENDER_VIS && (v as SenderVisValue).unmutedAt !== undefined);
        } catch {
          return false;
        }
      },
      // the six join together, from the first; the others are joined by then
      joinKind: kind === SENDER_VIS ? joinAll : async () => {},
      // one shared settle for the six (it runs once however many of them a page touched)
      settle,
      // a restore takes off what the account added that this Mac hadn't (a dismissed offer has nothing to take it back)
      cleared: async () => (kind === OFFER_DISMISSED ? undefined : { value: CLEARS[kind] }),
    }),
  );
}

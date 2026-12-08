import { DEFAULT_WRITING_PREFS, type Account, type AccountPatch, type WritingAccountPrefs, type WritingGlobalPrefs, type WritingPrefs } from "@terno/core";
import { contract } from "@terno/core/rpc";
import type { SyncRecord } from "@terno/store";
import type { FirstJoinContext, KindAdapter, LocalValue, RemoteChange } from "../kinds";
import type { RecordEdit } from "./recorder";
import { addressOf, collect, InvalidRecord, parseJson, refusedAsInvalid, SETTINGS_FAMILY } from "./settings";

/**
 * Plan 348 §1: an account's own settings (`acct`, one record per account address and field, so one mailbox through
 * Gmail here and IMAP there shares them), and the writing preferences that aren't per account (`writingPrefs`). An
 * account this Mac doesn't hold keeps its records in the mirror (the own-address set reads them, plan 320 §4.6) and takes
 * them when it's added. Removing an account changes nothing elsewhere.
 */

export const ACCT_KIND = "acct";
export const WRITING_KIND = "writingPrefs";
const WRITING_KEY = "global";

/**
 * an account's synced fields; `writing` is its writing preferences (instructions, Reply ready…); `signatureNew` and
 * `signatureReply` its default signatures (plan 351: ids in the one list, null for none)
 */
export const ACCT_FIELDS = ["displayName", "color", "senderName", "signatureNew", "signatureReply", "separateTabs", "followups", "ai", "feed", "unified", "writing"] as const;
export type AcctField = (typeof ACCT_FIELDS)[number];
type PatchField = Exclude<AcctField, "writing">;
const FIELDS: ReadonlySet<string> = new Set(ACCT_FIELDS);
/** the switches that read on when absent */
const ON_BY_DEFAULT: ReadonlySet<string> = new Set(["separateTabs", "followups", "ai", "feed", "unified"]);
/** plan 211's per-account AI switches: at a first join an explicit "off" on either side wins (only tightens) */
const AI_FIELDS: ReadonlySet<string> = new Set(["ai", "followups", "feed"]);
/** the fields whose value may be null (none): the default signatures */
const NULLABLE: ReadonlySet<string> = new Set(["signatureNew", "signatureReply"]);
/**
 * The writing permissions that only tighten at a first join, field by field (plan 348's code review, A1/G4): drafting
 * itself and learning from sent mail, and per account learning from its sent mail and preparing its replies. An explicit
 * off on either side wins and is pushed, so another device's "on" never starts the voice learner or a draft here.
 */
const WRITING_GLOBAL_OFF = ["enabled", "useSentMail"] as const;
const WRITING_ACCOUNT_OFF = ["useSentMail", "prepareReplies"] as const;

/** the general writing preferences with an off from either side kept; null: the account's as they are */
export function tightenGlobal(theirs: WritingGlobalPrefs, mine: WritingGlobalPrefs): WritingGlobalPrefs | null {
  const off = WRITING_GLOBAL_OFF.filter((f) => mine[f] === false && theirs[f] !== false);
  return off.length ? { ...theirs, ...Object.fromEntries(off.map((f) => [f, false])) } : null;
}

/**
 * An account's writing preferences with this Mac's off kept: its own explicit off, and its general "learn from sent mail"
 * off over the account's explicit on for the account (an on there would start the learner here); null: the account's as
 * they are
 */
export function tightenAccount(theirs: WritingAccountPrefs | null, mine: WritingAccountPrefs | undefined, mineGlobal: WritingGlobalPrefs): WritingAccountPrefs | null {
  const off = WRITING_ACCOUNT_OFF.filter((f) => {
    const offHere = mine?.[f] === false || (mine?.[f] === undefined && f === "useSentMail" && !mineGlobal.useSentMail && theirs?.[f] === true);
    return offHere && theirs?.[f] !== false;
  });
  return off.length ? { ...theirs, ...Object.fromEntries(off.map((f) => [f, false])) } : null;
}

export const acctKey = (email: string, field: AcctField): string => `${addressOf(email)} ${field}`;
function splitKey(key: string): { address: string; field: AcctField } | null {
  const at = key.lastIndexOf(" ");
  const field = key.slice(at + 1);
  return at > 0 && FIELDS.has(field) ? { address: key.slice(0, at), field: field as AcctField } : null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** an account field as this Mac has it (a switch absent reads on) */
function fieldOf(a: Account, f: PatchField): unknown {
  return ON_BY_DEFAULT.has(f) ? a[f] !== false : a[f];
}

function decodeField(field: AcctField, raw: unknown): unknown {
  if (field === "writing") {
    const r = contract["writing.prefs.set"].params.safeParse({ account: { accountId: 1, prefs: raw } });
    return r.success && r.data.account?.prefs ? r.data.account.prefs : undefined;
  }
  const r = contract["accounts.update"].params.safeParse({ id: 1, [field]: raw });
  return r.success ? (r.data as Record<string, unknown>)[field] : undefined;
}

function decodeGlobal(raw: unknown): WritingGlobalPrefs | undefined {
  const r = contract["writing.prefs.set"].params.safeParse({ global: raw });
  return r.success && r.data.global ? { ...DEFAULT_WRITING_PREFS.global, ...r.data.global } : undefined;
}

/** The records an account settings change makes (the person's own, through Settings → Accounts). */
export function accountEdits(account: Pick<Account, "email">, patch: AccountPatch): RecordEdit[] {
  return ACCT_FIELDS.flatMap((f) => (f !== "writing" && patch[f] !== undefined ? [{ kind: ACCT_KIND, key: acctKey(account.email, f), value: patch[f] }] : []));
}

/** The records a write of the writing preferences changes: the general ones, and each account's (by its address). */
export function writingEdits(accounts: readonly Account[], rawBefore: unknown, rawAfter: unknown): RecordEdit[] {
  const before = (rawBefore ?? {}) as Partial<WritingPrefs>;
  const after = (rawAfter ?? {}) as Partial<WritingPrefs>;
  const edits: RecordEdit[] = [];
  const global = (p: Partial<WritingPrefs>) => ({ ...DEFAULT_WRITING_PREFS.global, ...p.global });
  if (!same(global(before), global(after))) edits.push({ kind: WRITING_KIND, key: WRITING_KEY, value: global(after) });
  for (const a of accounts) {
    const [b, n] = [before.accounts?.[String(a.id)], after.accounts?.[String(a.id)]];
    if (same(b, n)) continue;
    edits.push(n === undefined ? { kind: ACCT_KIND, key: acctKey(a.email, "writing"), deleted: true } : { kind: ACCT_KIND, key: acctKey(a.email, "writing"), value: n });
  }
  return edits;
}

export interface AccountKindsHost {
  accounts(): Promise<Account[]>;
  writingPrefs(): Promise<WritingPrefs>;
  mirrored(kind: string, key: string): Promise<SyncRecord | null>;
  /** what Settings → Accounts does with a change, in remote mode */
  applyAccount(accountId: number, patch: AccountPatch): Promise<void>;
  /** an account's writing preferences, or none (null) */
  applyAccountWriting(accountId: number, prefs: WritingAccountPrefs | null): Promise<void>;
  applyWritingGlobal(prefs: WritingGlobalPrefs): Promise<void>;
}

/** an account field's value that isn't its default (only those are pushed at a seed, a first join or an account added) */
function differs(key: string, value: string): boolean {
  const k = splitKey(key);
  if (!k) return true;
  if (ON_BY_DEFAULT.has(k.field)) return value !== "true";
  if (NULLABLE.has(k.field)) return value !== "null";
  if (k.field === "writing") return value !== "{}";
  return true;
}

export function accountKinds(host: AccountKindsHost): KindAdapter[] {
  const apply = async (c: Pick<RemoteChange, "key" | "value" | "deleted">) => {
    const k = splitKey(c.key);
    if (!k) return;
    const value = c.deleted ? null : decodeField(k.field, parseJson(c.value));
    if (value === undefined || (value === null && k.field !== "writing" && !(NULLABLE.has(k.field) && !c.deleted))) throw new InvalidRecord();
    // every account here at that address (one mailbox may be here twice); none: kept for when it's added
    for (const a of (await host.accounts()).filter((x) => addressOf(x.email) === k.address)) {
      if (k.field === "writing") await refusedAsInvalid(() => host.applyAccountWriting(a.id, value as WritingAccountPrefs | null));
      else if (!same(fieldOf(a, k.field), value)) await refusedAsInvalid(() => host.applyAccount(a.id, { [k.field]: value } as AccountPatch));
    }
  };

  const local = async (): Promise<LocalValue[]> => {
    const [accounts, prefs] = await Promise.all([host.accounts(), host.writingPrefs()]);
    const out = new Map<string, string>();
    for (const a of accounts) {
      for (const f of ACCT_FIELDS) {
        const v = f === "writing" ? prefs.accounts[String(a.id)] : fieldOf(a, f);
        if (v !== undefined) out.set(acctKey(a.email, f), JSON.stringify(v));
      }
    }
    return [...out].map(([key, value]) => ({ key, value })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  };

  const acct: KindAdapter = {
    kind: ACCT_KIND,
    family: SETTINGS_FAMILY,
    applyRemote: apply,
    localValues: async (after, limit) => (await local()).filter((v) => after === null || v.key > after).slice(0, limit),
    differsFromDefault: differs,
    // a restore takes off writing preferences the account gave an account this Mac had none for (the rest were all kept)
    cleared: async (key) => {
      const k = splitKey(key);
      return k?.field === "writing" && (await host.accounts()).some((a) => addressOf(a.email) === k.address) ? { deleted: true } : undefined;
    },
    // the account's value wins, except an explicit "off" here on a per-account AI switch over the account's "on", and
    // the account's writing permissions field by field (A1/G4): this Mac's off is applied, never the account's on first
    joinKind: async (ctx: FirstJoinContext) => {
      // as the join's snapshot kept them (G11)
      const own = ctx.own(ACCT_KIND) ?? new Map((await local()).map((v) => [v.key, v.value]));
      for (const [key, value] of own) ctx.keep(ACCT_KIND, key, value);
      const ownGlobal = decodeGlobal(parseJson(ctx.own(WRITING_KIND)?.get(WRITING_KEY) ?? JSON.stringify((await host.writingPrefs()).global))) ?? DEFAULT_WRITING_PREFS.global;
      const account = await collect(ctx, ACCT_KIND);
      for (const r of account.values()) {
        const k = splitKey(r.key);
        if (k && AI_FIELDS.has(k.field) && own.get(r.key) === "false" && !r.deleted && r.value === "true") {
          await ctx.contribute(ACCT_KIND, r.key, false);
          continue;
        }
        if (k?.field === "writing" && (await host.accounts()).some((a) => addressOf(a.email) === k.address)) {
          const theirs = r.deleted ? null : (decodeField("writing", parseJson(r.value)) as WritingAccountPrefs | undefined);
          const tightened = theirs === undefined ? null : tightenAccount(theirs, parseJson(own.get(r.key) ?? "null") as WritingAccountPrefs | undefined, ownGlobal);
          if (tightened) {
            await apply({ key: r.key, value: JSON.stringify(tightened), deleted: false });
            await ctx.contribute(ACCT_KIND, r.key, tightened);
            continue;
          }
        }
        await ctx.apply(r);
      }
      for (const [key, value] of own) if (!account.has(key) && differs(key, value)) await ctx.contribute(ACCT_KIND, key, parseJson(value));
    },
  };

  const writing: KindAdapter = {
    kind: WRITING_KIND,
    family: SETTINGS_FAMILY,
    applyRemote: async (c) => {
      if (c.deleted || c.key !== WRITING_KEY) return;
      const v = decodeGlobal(parseJson(c.value));
      if (!v) throw new InvalidRecord();
      await refusedAsInvalid(() => host.applyWritingGlobal(v));
    },
    localValues: async (after) => (after === null ? [{ key: WRITING_KEY, value: JSON.stringify((await host.writingPrefs()).global) }] : []),
    differsFromDefault: (_key, value) => value !== JSON.stringify(DEFAULT_WRITING_PREFS.global),
    // A1/G4: the account's general writing preferences win, but this Mac's explicit off on drafting or on learning from
    // sent mail is kept, field by field, applied in their place (the learner never hears an "on" first) and pushed
    joinKind: async (ctx: FirstJoinContext) => {
      const mineText = ctx.own(WRITING_KIND)?.get(WRITING_KEY) ?? JSON.stringify((await host.writingPrefs()).global);
      ctx.keep(WRITING_KIND, WRITING_KEY, mineText);
      const mine = decodeGlobal(parseJson(mineText)) ?? DEFAULT_WRITING_PREFS.global;
      const r = (await collect(ctx, WRITING_KIND)).get(WRITING_KEY);
      if (!r || r.deleted) {
        if (mineText !== JSON.stringify(DEFAULT_WRITING_PREFS.global)) await ctx.contribute(WRITING_KIND, WRITING_KEY, mine);
        return;
      }
      const theirs = decodeGlobal(parseJson(r.value));
      const tightened = theirs && tightenGlobal(theirs, mine);
      if (!tightened) return ctx.apply(r);
      await refusedAsInvalid(() => host.applyWritingGlobal(tightened));
      await ctx.contribute(WRITING_KIND, WRITING_KEY, tightened);
    },
  };

  return [acct, writing];
}

/**
 * Plan 348 §1: an account just added here takes what the account's other devices set for its address, field by field,
 * and gives what it has of its own where they set nothing (its name, its color: plan 348's code review, A12), so two
 * Macs connecting one address end with one name.
 */
export async function applyAccountRecords(host: Pick<AccountKindsHost, "mirrored" | "writingPrefs">, account: Account, apply: (r: SyncRecord) => Promise<void>, contribute: (key: string, value: unknown) => Promise<void>): Promise<void> {
  const prefs = await host.writingPrefs();
  for (const f of ACCT_FIELDS) {
    const key = acctKey(account.email, f);
    const r = await host.mirrored(ACCT_KIND, key);
    if (r) {
      await apply(r);
      continue;
    }
    const v = f === "writing" ? prefs.accounts[String(account.id)] : fieldOf(account, f);
    if (v !== undefined && differs(key, JSON.stringify(v))) await contribute(key, v);
  }
}

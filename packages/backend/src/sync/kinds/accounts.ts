import { DEFAULT_WRITING_PREFS, type Account, type AccountPatch, type WritingAccountPrefs, type WritingGlobalPrefs, type WritingPrefs } from "@terno/core";
import { contract } from "@terno/core/rpc";
import type { SyncRecord } from "@terno/store";
import type { FirstJoinContext, KindAdapter, LocalValue, RemoteChange } from "../kinds";
import type { RecordEdit } from "./recorder";
import { addressOf, collect, InvalidRecord, parseJson, SETTINGS_FAMILY } from "./settings";

/**
 * Plan 348 §1: an account's own settings (`acct`, one record per account address and field, so one mailbox through
 * Gmail here and IMAP there shares them), and the writing preferences that aren't per account (`writingPrefs`). An
 * account this Mac doesn't hold keeps its records in the mirror (the own-address set reads them, plan 320 §4.6) and takes
 * them when it's added. Removing an account changes nothing elsewhere.
 */

export const ACCT_KIND = "acct";
export const WRITING_KIND = "writingPrefs";
const WRITING_KEY = "global";

/** an account's synced fields; `writing` is its writing preferences (instructions, Reply ready…) */
export const ACCT_FIELDS = ["displayName", "color", "senderName", "signature", "separateTabs", "followups", "ai", "feed", "unified", "writing"] as const;
export type AcctField = (typeof ACCT_FIELDS)[number];
type PatchField = Exclude<AcctField, "writing">;
const FIELDS: ReadonlySet<string> = new Set(ACCT_FIELDS);
/** the switches that read on when absent */
const ON_BY_DEFAULT: ReadonlySet<string> = new Set(["separateTabs", "followups", "ai", "feed", "unified"]);
/** plan 211's per-account AI switches: at a first join an explicit "off" on either side wins (only tightens) */
const AI_FIELDS: ReadonlySet<string> = new Set(["ai", "followups", "feed"]);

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

export function accountKinds(host: AccountKindsHost): KindAdapter[] {
  const apply = async (c: Pick<RemoteChange, "key" | "value" | "deleted">) => {
    const k = splitKey(c.key);
    if (!k) return;
    const value = c.deleted ? null : decodeField(k.field, parseJson(c.value));
    if (value === undefined || (value === null && k.field !== "writing")) throw new InvalidRecord();
    // every account here at that address (one mailbox may be here twice); none: kept for when it's added
    for (const a of (await host.accounts()).filter((x) => addressOf(x.email) === k.address)) {
      if (k.field === "writing") await host.applyAccountWriting(a.id, value as WritingAccountPrefs | null);
      else if (!same(fieldOf(a, k.field), value)) await host.applyAccount(a.id, { [k.field]: value } as AccountPatch);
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

  const differs = (key: string, value: string): boolean => {
    const k = splitKey(key);
    if (!k) return true;
    if (ON_BY_DEFAULT.has(k.field)) return value !== "true";
    if (k.field === "signature") return value !== '""';
    if (k.field === "writing") return value !== "{}";
    return true;
  };

  const acct: KindAdapter = {
    kind: ACCT_KIND,
    family: SETTINGS_FAMILY,
    applyRemote: apply,
    localValues: async (after, limit) => (await local()).filter((v) => after === null || v.key > after).slice(0, limit),
    differsFromDefault: differs,
    // the account's value wins, except an explicit "off" here on a per-account AI switch over the account's "on"
    joinKind: async (ctx: FirstJoinContext) => {
      const own = new Map((await local()).map((v) => [v.key, v.value]));
      for (const [key, value] of own) ctx.keep(ACCT_KIND, key, value);
      const account = await collect(ctx, ACCT_KIND);
      for (const r of account.values()) {
        const field = splitKey(r.key)?.field;
        if (field && AI_FIELDS.has(field) && own.get(r.key) === "false" && !r.deleted && r.value === "true") {
          await ctx.contribute(ACCT_KIND, r.key, false);
          continue;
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
      await host.applyWritingGlobal(v);
    },
    localValues: async (after) => (after === null ? [{ key: WRITING_KEY, value: JSON.stringify((await host.writingPrefs()).global) }] : []),
    differsFromDefault: (_key, value) => value !== JSON.stringify(DEFAULT_WRITING_PREFS.global),
  };

  return [acct, writing];
}

/** Plan 348 §1: an account just added here takes what the account's other devices set for its address. */
export async function applyAccountRecords(host: Pick<AccountKindsHost, "mirrored">, account: Pick<Account, "email">, apply: (r: SyncRecord) => Promise<void>): Promise<void> {
  for (const f of ACCT_FIELDS) {
    const r = await host.mirrored(ACCT_KIND, acctKey(account.email, f));
    if (r) await apply(r);
  }
}

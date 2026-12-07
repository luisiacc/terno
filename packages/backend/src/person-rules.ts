import { addressKey, PERSON_RULES_MAX, type PersonRule } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { MailStore } from "@terno/store";
import { NO_SYNC, type SyncChanges } from "./sync/changes";
import { PERSON, type PersonValue } from "./sync/kinds/choices-values";

/**
 * Plan 278 ("Counts as a person", from a sender's menu): your word on who is a person, which outranks every guess but
 * Spam's in plan 17's facts (People, "to reply to", Needs you). The store keeps the rules and recomputes the sender's
 * threads in the same command; here, the errors, the exact Undo and who's told. Local: nothing reaches a model or leaves
 * the machine.
 */

export interface PersonRulesHost {
  readonly store: MailStore;
  now(): number;
  uuid(): string;
  /** the threads the store recomputed (lists, counts, What matters read them); also wakes the facts' job for a sender with more */
  threadsChanged(threadIds: readonly number[]): void;
  /** the rules moved: every window's menus and Settings */
  listChanged(rules: readonly PersonRule[]): void;
  /** plan 348: each sender's rule is a synced record (`person`) */
  sync?: SyncChanges;
}

const ruleValue = (r: { email: string; name: string; person: boolean; at: number } | null, at: number): PersonValue =>
  r ? { rule: r.person ? "person" : "notPerson", email: r.email.trim(), name: r.name.trim(), at: r.at } : { rule: "none", at };

export class PersonRules {
  private readonly sync: SyncChanges;

  constructor(private readonly host: PersonRulesHost) {
    this.sync = host.sync ?? NO_SYNC;
  }

  list(): Promise<PersonRule[]> {
    return this.host.store.facts.rules.list();
  }

  /**
   * A person, or not, from now on. `prior`: the rule this replaced (the Undo's); `set` null: the sender had that rule already.
   * `remote` (plan 348): another device's rule, set when it was there; nothing's pushed.
   */
  async set(p: { email: string; name: string; person: boolean }, o: { remote?: { at: number } } = {}): Promise<{ set: PersonRule | null; prior: PersonRule | null }> {
    const key = addressKey(p.email);
    if (!key.includes("@")) throw new RpcError("BAD_REQUEST", L("errors.personRules.invalid"));
    const now = this.host.now();
    const rule = { id: this.host.uuid(), email: p.email, name: p.name, person: p.person, at: o.remote ? Math.min(o.remote.at, now) : now };
    const sync = o.remote ? null : await this.sync.change(PERSON, key, ruleValue(rule, now));
    const r = await this.host.store.facts.rules.set(rule, sync);
    if (r === "full") throw new RpcError("BAD_REQUEST", L("errors.personRules.full", { count: PERSON_RULES_MAX }));
    if (r.set && sync) this.sync.changed();
    if (r.set) await this.told(r.threadIds);
    return { set: r.set, prior: r.prior };
  }

  /** Back to the usual guesses. `id`: only that entry. `remote` (plan 348): another device's, nothing pushed. */
  async remove(p: { email: string; id?: string }, o: { remote?: boolean } = {}): Promise<{ removed: PersonRule | null }> {
    const key = addressKey(p.email);
    const sync = o.remote || !key.includes("@") ? null : await this.sync.change(PERSON, key, ruleValue(null, this.host.now()));
    const r = await this.host.store.facts.rules.remove(key, p.id, sync);
    if (r.removed && sync) this.sync.changed();
    if (r.removed) await this.told(r.threadIds);
    return { removed: r.removed };
  }

  /** An Undo: `to` (or none) only while the rule is still `expect`; never one dated later than now. */
  async restore(p: { email: string; expect: string | null; to: Omit<PersonRule, "key"> | null }): Promise<{ restored: boolean }> {
    const key = addressKey(p.email);
    const to = p.to && { ...p.to, key, email: p.to.email.trim(), at: Math.min(p.to.at, this.host.now()) };
    if (to && addressKey(to.email) !== key) throw new RpcError("BAD_REQUEST", L("errors.personRules.invalid"));
    const sync = key.includes("@") ? await this.sync.change(PERSON, key, ruleValue(to, this.host.now())) : null;
    const r = await this.host.store.facts.rules.restore(key, p.expect, to, sync);
    if (r.restored && sync) this.sync.changed();
    if (r.restored) await this.told(r.threadIds);
    return { restored: r.restored };
  }

  // every change tells, threads or none: a sender past the inline bound has its facts' job to wake (Codex review, #5)
  private async told(threadIds: readonly number[]): Promise<void> {
    this.host.threadsChanged(threadIds);
    this.host.listChanged(await this.list());
  }
}

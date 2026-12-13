import type { Address, ForwardHomeState, ForwardRuleKind, ForwardRuleSyncState, ForwardSyncState } from "@terno/core";
import { formatList, t } from "@terno/i18n";
import { create } from "zustand";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";

/**
 * Plan 321 §5 and §8: forwarding where categories and filters sync, as the windows see it (the backend's state at startup
 * and on its `forwardSync` event): each account's home (who forwards its mail, held, away and offered here, what a
 * take-over left to the person, the devices to move it to), each rule's approvals, and whether syncing is off here. Empty
 * while this Mac doesn't sync: nothing shows, and forwarding is plan 116's.
 */

interface ForwardSyncStore {
  state: ForwardSyncState;
  /** "Turn it on here?" put off (rule and accounts) for this session: asked again when it changes or Terno starts */
  later: ReadonlySet<string>;
  /** accounts whose answer or take-over is on its way (its buttons wait) */
  busy: ReadonlySet<number>;
}

const EMPTY: ForwardSyncState = { accounts: [], rules: [], localOnly: false };
export const useForwardSync = create<ForwardSyncStore>(() => ({ state: EMPTY, later: new Set(), busy: new Set() }));

export function applyForwardSync(state: ForwardSyncState): void {
  useForwardSync.setState({ state });
}

export async function loadForwardSync(): Promise<void> {
  applyForwardSync(await client.call("forwards.syncState", {}));
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const deviceOr = (device: string | null) => device ?? t("forward.sync.anotherDevice");

/** Who a rule forwards to, as the notice says it: "Ana", "Ana and 2 more". */
export function whoOf(to: readonly Address[]): string {
  const first = to[0];
  const name = first ? first.name || first.email : "";
  return to.length > 1 ? t("forward.toMany", { name, count: to.length - 1 }) : name;
}

/** plan 426: the addresses themselves, five at most then a count (a name in a synced rule is anyone's to choose) */
const SHOWN_ADDRESSES = 5;
const addressesOf = (to: readonly Address[]) => {
  const emails = to.map((a) => a.email);
  return emails.length > SHOWN_ADDRESSES ? t("forward.toMany", { name: emails.slice(0, SHOWN_ADDRESSES).join(", "), count: emails.length - SHOWN_ADDRESSES }) : formatList(emails);
};

/**
 * Plan 426: what taking an account's forwarding over forwards from here, said wherever a take-over is offered (the
 * notice, the forward dialog) before the person takes it; null: nothing beyond what this Mac approved
 */
export function takeOverForwards(away: NonNullable<ForwardHomeState["away"]>): string | null {
  if (!away.forwards.length) return null;
  return t("forward.sync.awayForwards", { list: formatList(away.forwards.map((f) => t("forward.sync.awayForward", { category: f.name, to: addressesOf(f.to) }))) });
}

/** a rule's "Turn it on here?" key: changes when the accounts waiting for it do */
export const laterKey = (r: Pick<ForwardRuleSyncState, "kind" | "id" | "unapproved">) => `${r.kind}:${r.id}:${r.unapproved.join(",")}`;

/**
 * the rules turned on from another device that wait for this Mac's yes ("Turn it on here?"), not put off: whenever an
 * account here waits for one, whether or not the device that turned it on is known (plan 321 review G6)
 */
export function askedHere(state: ForwardSyncState, later: ReadonlySet<string>): ForwardRuleSyncState[] {
  return state.rules.filter((r) => r.unapproved.length > 0 && !later.has(laterKey(r)));
}

/** the device that turned a rule on, as the question names it ("another device" when it isn't known) */
export const turnedOnFrom = (r: Pick<ForwardRuleSyncState, "turnedOnFrom">) => deviceOr(r.turnedOnFrom);

export function ruleState(state: ForwardSyncState, kind: ForwardRuleKind, id: number): ForwardRuleSyncState | undefined {
  return state.rules.find((r) => r.kind === kind && r.id === id);
}

function busy(accountId: number, on: boolean): void {
  useForwardSync.setState((s) => {
    const next = new Set(s.busy);
    if (on) next.add(accountId);
    else next.delete(accountId);
    return { busy: next };
  });
}

async function refresh(): Promise<void> {
  await loadForwardSync().catch(() => {});
}

/** "Send them from this Mac": this Mac takes over the account's forwards from the device that's away. */
export async function takeOver(home: ForwardHomeState): Promise<void> {
  busy(home.accountId, true);
  try {
    const { ok } = await client.call("forwards.takeOver", { accountId: home.accountId });
    if (ok) snack.success(t("forward.sync.taken"));
    else snack(t("forward.sync.notAway", { device: deviceOr(home.away?.device ?? null) }));
  } catch (error) {
    snack.error(t("forward.sync.takeFailed"), { description: errorText(error) });
  } finally {
    busy(home.accountId, false);
    await refresh();
  }
}

/** "Forward them" (true) or "Leave them": what a take-over couldn't be sure went out. */
export async function answerTakeOver(accountId: number, forward: boolean): Promise<void> {
  busy(accountId, true);
  try {
    await client.call("forwards.answerTakeOver", { accountId, forward });
  } catch (error) {
    snack.error(t("forward.answerFailed"), { description: errorText(error) });
  } finally {
    busy(accountId, false);
    await refresh();
  }
}

/** On the home: its forwards are sent from `to` from now on (its queue finishes here first). */
export async function moveHome(accountId: number, to: { installId: string; name: string }): Promise<boolean> {
  busy(accountId, true);
  try {
    const { ok, unfinished } = await client.call("forwards.moveHome", { accountId, to: to.installId });
    if (ok) snack.success(t("forward.sync.moved", { device: to.name }));
    // a forward here isn't finished in order yet (a message still waiting for its body): later, nothing sent twice
    else if (unfinished) snack.error(t("forward.sync.moveUnfinished", { device: to.name }));
    else snack.error(t("forward.sync.moveFailed", { device: to.name }));
    return ok;
  } catch (error) {
    snack.error(t("forward.sync.moveFailed", { device: to.name }), { description: errorText(error) });
    return false;
  } finally {
    busy(accountId, false);
    await refresh();
  }
}

/** "Turn it on here": this Mac approves the rule's forward for the accounts it holds. */
export async function turnOnHere(rule: Pick<ForwardRuleSyncState, "kind" | "id">): Promise<void> {
  try {
    const { ok } = await client.call("forwards.approve", { rule: { kind: rule.kind, id: rule.id } });
    if (ok) snack.success(t("forward.sync.turnedOnHere"));
    else snack.error(t("forward.sync.turnOnFailed"));
  } catch (error) {
    snack.error(t("forward.sync.turnOnFailed"), { description: errorText(error) });
  } finally {
    await refresh();
  }
}

/** "Forward from this Mac too": forwards sync managed for the account go from this Mac too while it doesn't sync (plan 321 review A1). */
export async function forwardHere(accountId: number): Promise<void> {
  busy(accountId, true);
  try {
    const { ok } = await client.call("forwards.forwardHere", { accountId });
    if (ok) snack.success(t("forward.sync.turnedOnHere"));
    else snack.error(t("forward.sync.turnOnFailed"));
  } catch (error) {
    snack.error(t("forward.sync.turnOnFailed"), { description: errorText(error) });
  } finally {
    busy(accountId, false);
    await refresh();
  }
}

/** "Not now": the question goes for this session (asked again when the rule or its accounts change) */
export function putOffTurnOn(rule: ForwardRuleSyncState): void {
  useForwardSync.setState((s) => ({ later: new Set([...s.later, laterKey(rule)]) }));
}

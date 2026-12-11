import type { Filter, FilterRule } from "@terno/core";
import { t } from "@terno/i18n";
import type { RpcLike } from "./rpc";

/**
 * Plan 382 §3 (Neon's review, 10): Settings → Rules' acts that every host does alike: Terno's rules off at once, and a
 * rule applied to existing mail (a background job), with the words each ends in.
 */

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Plan 90: the enabled ones of these rules off at once, each only if unchanged since read. The token `similar.undo` takes
 * to turn back on exactly those (an edit meanwhile wins), or null when none was on (nothing asked: the call takes one id
 * at least). Never throws: a failure partway still gives the token for what it turned off before it (the error's
 * details), so its Undo is offered (Astra's review, 14).
 */
export async function turnRulesOff(rpc: RpcLike, filters: readonly Pick<Filter, "id" | "enabled">[]): Promise<{ changed: number; filterUndo: number | null; error: string | null }> {
  const ids = filters.filter((f) => f.enabled).map((f) => f.id);
  if (!ids.length) return { changed: 0, filterUndo: null, error: null };
  try {
    return { ...(await rpc.call("filters.setEnabled", { ids, enabled: false })), error: null };
  } catch (error) {
    const token = (error as { details?: { filterUndo?: unknown } }).details?.filterUndo;
    return { changed: 0, filterUndo: typeof token === "number" ? token : null, error: errorText(error) };
  }
}

/**
 * One rule on or off (its switch in the list): only its enabled state changes, never its rule or name, so an edit made
 * on another device since this list was read stays (Astra's review, 4; `filters.save` would write the list's copy back).
 */
export const setRuleEnabled = (rpc: RpcLike, id: number, enabled: boolean) => rpc.call("filters.setEnabled", { ids: [id], enabled });

/** Turned off rules back on, as they were (`turnRulesOff`'s token) */
export const turnRulesBack = (rpc: RpcLike, filterUndo: number) => rpc.call("similar.undo", { undoId: null, filterUndo });

let job = 0;

/**
 * Plan 89: a rule applied to existing mail, as a backend job: `progress` hears how far it got (`bulkProgress`), and the
 * answer is what to say: how many conversations it changed, or how many before it failed. Never throws.
 */
export async function applyRule(rpc: RpcLike, id: number, progress?: (done: number, total: number) => void): Promise<{ ok: boolean; text: string }> {
  const jobId = `rule-${Date.now()}-${++job}`;
  const off = progress ? rpc.on("bulkProgress", (p) => p.jobId === jobId && progress(p.done, p.total)) : null;
  try {
    const r = await rpc.call("filters.apply", { id, jobId });
    return { ok: true, text: t("filters.applied", { count: r.affectedThreads }) };
  } catch (error) {
    const done = (error as { details?: { affectedThreads?: unknown } }).details?.affectedThreads;
    return { ok: false, text: typeof done === "number" && done > 0 ? t("filters.applyPartial", { count: done, error: errorText(error) }) : t("filters.applyFailed", { error: errorText(error) }) };
  } finally {
    off?.();
  }
}

/** how many of the newest matches a rule's preview shows (the desktop's six) */
export const PREVIEW_SAMPLE = 6;

/**
 * Plan 382 (Astra's review, 3): Apply acts on what the user was shown. The saved rule is counted again just before it
 * runs; when it matches more than the count they saw (or no count was known), `confirm` hears the new count and Apply
 * runs only on a yes. Null when it didn't run; else what to say, as `applyRule` (a count that can't be had says so,
 * and nothing runs).
 */
export async function applyAsShown(
  rpc: RpcLike,
  saved: { id: number; rule: FilterRule },
  shown: number | null,
  confirm: (count: number) => Promise<boolean>,
  progress?: (done: number, total: number) => void,
): Promise<{ ok: boolean; text: string } | null> {
  let count: number;
  try {
    count = (await rpc.call("filters.preview", { rule: saved.rule, limit: 0 })).count;
  } catch (error) {
    return { ok: false, text: t("filters.applyFailed", { error: errorText(error) }) };
  }
  if ((shown === null || count > shown) && !(await confirm(count))) return null;
  return applyRule(rpc, saved.id, progress);
}

import type { Filter } from "@terno/core";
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
 * at least).
 */
export async function turnRulesOff(rpc: RpcLike, filters: readonly Pick<Filter, "id" | "enabled">[]): Promise<{ changed: number; filterUndo: number | null }> {
  const ids = filters.filter((f) => f.enabled).map((f) => f.id);
  if (!ids.length) return { changed: 0, filterUndo: null };
  return rpc.call("filters.setEnabled", { ids, enabled: false });
}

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

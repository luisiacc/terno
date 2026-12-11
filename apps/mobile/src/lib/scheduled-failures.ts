import type { RpcLike } from "@terno/client/rpc";
import type { ScheduledFailure, ScheduledSnapshot } from "@terno/core/rpc";

/**
 * Plan 397 §4 (Astra's step 4 review, 8): a held or scheduled send the backend couldn't send went back to Drafts; the
 * phone says so, once each, with Open draft, and tells the backend it was seen (`scheduled.ackFailed`). Read at start
 * and from every `scheduled` event.
 */
export function watchScheduledFailures(rpc: RpcLike, show: (f: ScheduledFailure) => void): () => void {
  const said = new Set<string>();
  let live = true;
  const take = (snapshot: ScheduledSnapshot) => {
    if (!live) return;
    const fresh = snapshot.failed.filter((f) => !said.has(f.id));
    if (!fresh.length) return;
    for (const f of fresh) {
      said.add(f.id);
      show(f);
    }
    void rpc.call("scheduled.ackFailed", { ids: fresh.map((f) => f.id) }).catch(() => {});
  };
  rpc.call("scheduled.list", {}).then(take, () => {});
  const off = rpc.on("scheduled", take);
  return () => {
    live = false;
    off();
  };
}

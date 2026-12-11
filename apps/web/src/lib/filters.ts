import { t } from "@terno/i18n";
import { client } from "~/rpc/connection";
import { snack } from "~/lib/snack";
import { applyRule } from "@terno/client/rules";
import { reloadList } from "~/state/list";

/**
 * Plan 89: a filter applied to existing mail runs in the background, owned
 * here rather than by the dialog (closing it keeps it going): a progress
 * snack that ends with how many conversations it changed, or, when it fails
 * partway, how many it changed before that.
 */
export async function applyFilter(id: number, name: string): Promise<void> {
  const title = t("filters.applying", { name });
  const snackId = snack.loading(t("actions.job", { title }));
  // plan 382: the job and its words are the phone's too (`@terno/client/rules`)
  const r = await applyRule(client, id, (done, total) => done < total && snack.progress(snackId, t("actions.jobProgress", { title, done, total })));
  if (r.ok) snack.success(r.text, { id: snackId, duration: 6000 });
  else snack.error(r.text, { id: snackId });
  void reloadList({ keepSelection: true });
}

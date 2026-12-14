import { inboxArriving } from "@terno/client/account-status";
import type { ListPlace } from "@terno/client/thread-actions";
import { TABS } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo } from "react";
import { useBoot } from "../../../lib/boot";
import { namedReads, useMailScope } from "../../../lib/mail-scope";
import { folderOfParam, type MailboxParams } from "../../../routes";
import { usePalette } from "../../../theme";
import { groundOptions, listGround, useListCards } from "../../../ui/list-look";
import { ThreadList } from "../../../ui/thread-list";
import { ConnectionLine } from "../../../ui/connection-line";
import { HeaderActions } from "../../../ui/header-actions";

/**
 * One mailbox (plan 397 §2): a view, a category's, a folder's or (plan 419 §3) a provider's label, a page at a time, its
 * rows acting through it. Opened from the Mail menu, so it's the Mail scope's: one account's, a Space's, or every one.
 */
export default function Mailbox() {
  const params = useLocalSearchParams<Omit<MailboxParams, "view" | "tab"> & { view: string; tab?: string }>();
  const view = (["inbox", "starred", "sent", "archive", "spam", "trash", "all"] as const).find((v) => v === params.view) ?? "inbox";
  const named = params.accountId ? Number(params.accountId) : null;
  const categoryId = params.categoryId ? Number(params.categoryId) : null;
  const folder = params.folder ? folderOfParam(params.folder) : null;
  const tab = TABS.find((x) => x === params.tab) ?? null;
  // plan 419: every account's list is the Mail scope's (a folder names its own account, while it's in the scope)
  const scope = useMailScope();
  const boot = useBoot();
  const p = usePalette();
  // plan 454: the list's ground, the canvas under cards
  const cards = useListCards();
  const reads = namedReads(scope, named);
  // (before the accounts are known nothing is outside)
  const outside = reads === null && boot !== null;
  const accountId = reads ? (reads.accountId ?? null) : named;
  const accounts = reads?.accounts ?? null;
  // its account left the scope (out of the Space, or removed): nothing of it shows, and the page goes back
  const router = useRouter();
  useEffect(() => {
    if (outside && router.canGoBack()) router.back();
  }, [outside, router]);
  const source = useMemo(
    () => ({ list: { view, ...(accountId !== null ? { accountId } : accounts ? { accounts } : {}), ...(categoryId !== null ? { categoryId } : {}), ...(folder !== null ? { folder } : {}), ...(tab ? { tab } : {}) } }),
    [view, accountId, accounts, categoryId, folder, tab],
  );
  const place = useMemo<ListPlace>(() => ({ view, accountId, categoryId, reviewCategoryId: null, folder, query: "", ...(tab ? { gmailTab: tab } : {}) }), [view, accountId, categoryId, folder, tab]);
  const title = params.title || t("view.inbox");
  // an Inbox whose accounts are still on their first download says it's coming (plan 379 §7)
  const inbox = view === "inbox" && categoryId === null && folder === null && !tab;
  const arriving = inbox && boot && inboxArriving(scope.accounts, accountId) ? t("firstSync.title") : undefined;
  return (
    <>
      <Stack.Screen options={{ title, ...groundOptions(listGround(p, cards)) }} />
      <HeaderActions compose={{ accountId }} />
      {outside ? null : <ThreadList source={source} tab="mail" label={title} empty={t(inbox ? "list.empty.inboxTitle" : "list.empty.title")} place={place} arriving={arriving} header={<ConnectionLine />} />}
    </>
  );
}

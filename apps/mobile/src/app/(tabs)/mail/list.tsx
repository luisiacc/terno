import { inboxArriving } from "@terno/client/account-status";
import type { ListPlace } from "@terno/client/thread-actions";
import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { useBoot } from "../../../lib/boot";
import { folderOfParam, type MailboxParams } from "../../../routes";
import { ThreadList } from "../../../ui/thread-list";
import { ConnectionLine } from "../../../ui/connection-line";
import { HeaderActions } from "../../../ui/header-actions";

/** One mailbox (plan 377 §2): a view, an account's Inbox, a category's or a folder's list, a page at a time, its rows acting through it. */
export default function Mailbox() {
  const params = useLocalSearchParams<Omit<MailboxParams, "view"> & { view: string }>();
  const view = (["inbox", "starred", "sent", "archive", "spam", "trash", "all"] as const).find((v) => v === params.view) ?? "inbox";
  const accountId = params.accountId ? Number(params.accountId) : null;
  const categoryId = params.categoryId ? Number(params.categoryId) : null;
  const folder = params.folder ? folderOfParam(params.folder) : null;
  const source = useMemo(
    () => ({ list: { view, ...(accountId !== null ? { accountId } : {}), ...(categoryId !== null ? { categoryId } : {}), ...(folder !== null ? { folder } : {}) } }),
    [view, accountId, categoryId, folder],
  );
  const place = useMemo<ListPlace>(() => ({ view, accountId, categoryId, reviewCategoryId: null, folder, query: "" }), [view, accountId, categoryId, folder]);
  const title = params.title || t("view.inbox");
  // an Inbox whose accounts are still on their first download says it's coming (plan 379 §7)
  const boot = useBoot();
  const inbox = view === "inbox" && categoryId === null && folder === null;
  const arriving = inbox && boot && inboxArriving(boot.accounts, accountId) ? t("firstSync.title") : undefined;
  return (
    <>
      <Stack.Screen options={{ title }} />
      <HeaderActions compose={{ accountId }} />
      <ThreadList source={source} tab="mail" label={title} empty={t(inbox ? "list.empty.inboxTitle" : "list.empty.title")} place={place} arriving={arriving} header={<ConnectionLine />} />
    </>
  );
}

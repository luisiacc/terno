import { inboxArriving } from "@terno/client/account-status";
import type { ListPlace } from "@terno/client/thread-actions";
import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo } from "react";
import { useBoot } from "../../../lib/boot";
import { useSpace } from "../../../lib/space";
import { folderOfParam, type MailboxParams } from "../../../routes";
import { ThreadList } from "../../../ui/thread-list";
import { ConnectionLine } from "../../../ui/connection-line";
import { HeaderActions } from "../../../ui/header-actions";

/** One mailbox (plan 397 §2): a view, an account's Inbox, a category's or a folder's list, a page at a time, its rows acting through it. */
export default function Mailbox() {
  const params = useLocalSearchParams<Omit<MailboxParams, "view"> & { view: string }>();
  const view = (["inbox", "starred", "sent", "archive", "spam", "trash", "all"] as const).find((v) => v === params.view) ?? "inbox";
  const accountId = params.accountId ? Number(params.accountId) : null;
  const categoryId = params.categoryId ? Number(params.categoryId) : null;
  const folder = params.folder ? folderOfParam(params.folder) : null;
  // plan 382 §6: every account's list is the space's
  const space = useSpace();
  const reads = accountId === null ? space.reads : null;
  const source = useMemo(
    () => ({ list: { view, ...(accountId !== null ? { accountId } : (reads ?? {})), ...(categoryId !== null ? { categoryId } : {}), ...(folder !== null ? { folder } : {}) } }),
    [view, accountId, categoryId, folder, reads],
  );
  // an account's mailbox, its account gone from the space: back to Mailboxes (Neon's review, 4)
  const router = useRouter();
  const outside = accountId !== null && space.ids !== null && !space.ids.includes(accountId);
  useEffect(() => {
    if (outside && router.canGoBack()) router.back();
  }, [outside, router]);
  const place = useMemo<ListPlace>(() => ({ view, accountId, categoryId, reviewCategoryId: null, folder, query: "" }), [view, accountId, categoryId, folder]);
  const title = params.title || t("view.inbox");
  // an Inbox whose accounts are still on their first download says it's coming (plan 379 §7)
  const boot = useBoot();
  const inbox = view === "inbox" && categoryId === null && folder === null;
  const arriving = inbox && boot && inboxArriving(space.accounts, accountId) ? t("firstSync.title") : undefined;
  return (
    <>
      <Stack.Screen options={{ title }} />
      <HeaderActions compose={{ accountId }} />
      <ThreadList source={source} tab="mail" label={title} empty={t(inbox ? "list.empty.inboxTitle" : "list.empty.title")} place={place} arriving={arriving} header={<ConnectionLine />} />
    </>
  );
}

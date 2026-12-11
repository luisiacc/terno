import type { NoticeTarget } from "@terno/client/notice-target";
import type { Account } from "@terno/core";
import { useRouter, type Href } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";
import type { Which } from "../host/mailbox";
import type { pendingOpen } from "../host/notices";
import { mailboxHref, readerHref } from "../routes";
import { firstInbox } from "./mailboxes";
import { useSwitchMailbox } from "./mailbox-context";

/**
 * Plan 381 §4: where a notification's tap lands in yours. A conversation opens in the Mail tab's stack (Back: Mailboxes);
 * a burst, its account's Inbox (plan 238), or the Inbox the Mail tab opens on when the account is gone or none is named;
 * the morning brief and promises come due, What matters (the phone has no Follow-ups list of its own).
 */
export function noticeHref(target: NoticeTarget, accounts: readonly Account[]): Href {
  switch (target.to) {
    case "thread":
      return readerHref("mail", String(target.threadId)) as Href;
    case "inbox": {
      const account = target.accountId === null ? undefined : accounts.find((a) => a.id === target.accountId);
      return mailboxHref(account ? { view: "inbox", title: account.displayName || account.email, accountId: String(account.id) } : firstInbox(accounts)) as Href;
    }
    case "whatMatters":
    case "followups":
      return "/";
  }
}

/**
 * Opens the tap waiting in `pending` once yours is on the screen with its accounts (`ready`); a tap that came while the
 * sample mail is open switches to yours first (Settings' sheet goes with the switch). On Welcome (no account) it's dropped.
 */
export function useNoticeOpen(pending: ReturnType<typeof pendingOpen>, which: Which, accounts: readonly Account[] | null, welcome: boolean): void {
  const router = useRouter();
  const switchMailbox = useSwitchMailbox();
  const tap = useSyncExternalStore(pending.subscribe, pending.peek);
  useEffect(() => {
    if (!tap) return;
    if (which !== "mail") {
      void switchMailbox("mail");
      return;
    }
    if (!accounts) return;
    pending.take();
    if (welcome) return;
    // where it opens is read in yours now: the message the notification named, wherever it is (Astra's review, 1)
    void tap.resolve().then((target) => {
      // another tap came meanwhile: that one opens
      if (pending.peek()) return;
      if (router.canDismiss()) router.dismissAll();
      router.navigate(noticeHref(target, accounts));
    }, () => {});
  }, [tap, which, accounts, welcome, pending, router, switchMailbox]);
}

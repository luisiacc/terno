import type { NoticeTarget } from "@terno/client/notice-target";
import type { Account, Space } from "@terno/core";
import { useRouter, type Href } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";
import type { Which } from "../host/mailbox";
import type { pendingOpen } from "../host/notices";
import { calendarHref, readerHref } from "../routes";
import { mailAccount } from "./mail-scope";
import { useSwitchMailbox } from "./mailbox-context";
import { useSpace, type SpaceView } from "./space";

/**
 * Plan 381 §4: where a notification's tap lands in yours. A conversation opens in the Mail tab's stack (Back: the Inbox);
 * a burst, its account's Inbox (plan 238), or all accounts' when the account is gone or none is named (plan 419);
 * the morning brief and promises come due, What matters (the phone has no Follow-ups list of its own); an event's alert,
 * the Calendar tab on its day while Calendar is on here (plan 475), else What matters. With AI hidden (plan 505), Mail in
 * What matters' place, which isn't there.
 */
export function noticeHref(target: NoticeTarget, noAi = false, calendarOn = false): Href {
  switch (target.to) {
    case "thread":
      return readerHref("mail", String(target.threadId)) as Href;
    case "inbox":
      // plan 419: the Mail tab's root is the Inbox; whose it shows is `noticeAccount`'s
      return "/mail";
    case "whatMatters":
    case "followups":
      return noAi ? "/mail" : "/";
    case "calendar":
      return calendarOn ? (calendarHref(target.day) as Href) : noAi ? "/mail" : "/";
  }
}

/**
 * Plan 419: the account a burst's tap shows the Inbox of (the Mail scope's choice): its account while it's here, else
 * all accounts (null); undefined for a tap that opens no Inbox.
 */
export function noticeAccount(target: NoticeTarget, accounts: readonly Account[]): number | null | undefined {
  if (target.to !== "inbox") return undefined;
  return target.accountId !== null && accounts.some((a) => a.id === target.accountId) ? target.accountId : null;
}

/**
 * Plan 382 (Astra's review, 8): the space a tap lands in. Its account's conversation or Inbox shows in the space open when
 * it holds that account (or with none open); else in the first space that does, else in All accounts (`null`). A tap
 * naming no account (the brief, promises come due, a burst of every account) stays where it is (`undefined`), as does
 * one whose account the space can't be told from: a conversation with no account named goes to All accounts.
 */
export function noticeSpace(target: NoticeTarget, view: Pick<SpaceView, "ids" | "offered">): string | null | undefined {
  if (view.ids === null) return undefined;
  const accountId = target.to === "thread" ? (target.accountId ?? null) : target.to === "inbox" ? target.accountId : undefined;
  if (accountId === undefined) return undefined;
  if (accountId === null) return target.to === "thread" ? null : undefined;
  if (view.ids.includes(accountId)) return undefined;
  return view.offered.find((s: Space) => s.accounts.includes(accountId))?.id ?? null;
}

/**
 * Opens the tap waiting in `pending` once yours is on the screen with its accounts (`ready`); a tap that came while the
 * sample mail is open switches to yours first (Settings' sheet goes with the switch). On Welcome (no account) it's dropped.
 */
export function useNoticeOpen(pending: ReturnType<typeof pendingOpen>, which: Which, accounts: readonly Account[] | null, welcome: boolean, noAi: boolean, calendarOn: boolean): void {
  const router = useRouter();
  const switchMailbox = useSwitchMailbox();
  const space = useSpace();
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
    // where it opens is read in yours now: the message the notification named, wherever it is (plan 381, Astra's review, 1)
    void tap.resolve().then((target) => {
      // another tap came meanwhile: that one opens, or has
      if (!pending.latest(tap)) return;
      if (router.canDismiss()) router.dismissAll();
      // its account's space first, so what it opens is shown (plan 382, Astra's review, 8)
      const to = noticeSpace(target, space);
      if (to !== undefined) space.switchTo(to);
      const account = noticeAccount(target, accounts);
      if (account !== undefined) mailAccount.open(which, account);
      router.navigate(noticeHref(target, noAi, calendarOn));
    }, () => {});
  }, [tap, which, accounts, welcome, noAi, calendarOn, pending, router, switchMailbox, space]);
}

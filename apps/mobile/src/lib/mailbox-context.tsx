import { t } from "@terno/i18n";
import { useRouter } from "expo-router";
import { createContext, useCallback, useContext, type ReactNode } from "react";
import type { Which } from "../host/mailbox";
import { snack } from "../ui/snack-store";

/**
 * Plan 379 §1: which mailbox is open, and the way to the other, for the screens that offer it (Welcome, Settings). The
 * root layout gives it, so a screen never imports the app's connection (as with the client, plan 377 §1).
 */
export interface MailboxControl {
  which: Which;
  switchTo(which: Which): Promise<"switched" | "already" | "busy" | { refused: string }>;
  /** after a sign-in on Welcome: the tabs open on Mail once the account is there */
  landOnMail(): void;
}

const MailboxContext = createContext<MailboxControl>({ which: "mail", switchTo: async () => "busy", landOnMail() {} });

export function MailboxProvider({ value, children }: { value: MailboxControl; children: ReactNode }) {
  return <MailboxContext.Provider value={value}>{children}</MailboxContext.Provider>;
}

export const useMailbox = (): MailboxControl => useContext(MailboxContext);

/**
 * Opens the other mailbox: Settings' sheet goes first, so the navigation the next mailbox starts from is the tabs' or
 * Welcome's, never a page of the last one's (Neon on plan 379, 4). A refusal (a send under way, a draft unsaved) is said.
 */
export function useSwitchMailbox(): (which: Which) => Promise<boolean> {
  const { switchTo } = useMailbox();
  const router = useRouter();
  return useCallback(
    async (which: Which) => {
      if (router.canDismiss()) router.dismissAll();
      const result = await switchTo(which);
      if (typeof result === "object") snack.error(result.refused);
      else if (result === "busy") snack.error(t("mobile.mailbox.busy"));
      return result === "switched" || result === "already";
    },
    [switchTo, router],
  );
}

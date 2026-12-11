import { t } from "@terno/i18n";
import { useRouter } from "expo-router";
import { createContext, useCallback, useContext, type ReactNode } from "react";
import { Alert } from "react-native";
import type { Which } from "../host/mailbox";
import { snack } from "../ui/snack-store";
import { discardStuckWriting, stuckWriting } from "./writing";

/**
 * Plan 379 §1: which mailbox is open, and the way to the other, for the screens that offer it (Welcome, Settings). The
 * root layout gives it, so a screen never imports the app's connection (as with the client, plan 377 §1).
 */
export interface MailboxControl {
  which: Which;
  switchTo(which: Which): Promise<"switched" | "already" | "busy" | { refused: string }>;
  /** after a sign-in on Welcome: the tabs open on Mail once the account is there; settles then (Welcome has gone) */
  landOnMail(): Promise<void>;
}

const MailboxContext = createContext<MailboxControl>({ which: "mail", switchTo: async () => "busy", landOnMail: async () => {} });

export function MailboxProvider({ value, children }: { value: MailboxControl; children: ReactNode }) {
  return <MailboxContext.Provider value={value}>{children}</MailboxContext.Provider>;
}

export const useMailbox = (): MailboxControl => useContext(MailboxContext);

/**
 * Opens the other mailbox: Settings' sheet goes first, so the navigation the next mailbox starts from is the tabs' or
 * Welcome's, never a page of the last one's (Neon on plan 379, 4). A refusal (a send under way, a draft unsaved) is said;
 * a snippet or signature that couldn't be saved asks: fix it (its list), or discard what wasn't saved and switch (plan
 * 382, Astra's review, 6), never a switch held for good.
 *
 * `dismiss: false` (Welcome's steps, plan 386): nothing is dismissed first. Welcome leaves by the root's guard once the
 * switch went through; dismissing before the answer would drop a refused switch back on the first page.
 */
export function useSwitchMailbox({ dismiss = true }: { dismiss?: boolean } = {}): (which: Which) => Promise<boolean> {
  const { switchTo } = useMailbox();
  const router = useRouter();
  const run = useCallback(
    async (which: Which): Promise<boolean> => {
      if (dismiss && router.canDismiss()) router.dismissAll();
      const result = await switchTo(which);
      const stuck = typeof result === "object" ? stuckWriting() : null;
      if (stuck)
        Alert.alert(t("mobile.mailbox.listsUnsaved"), t("mobile.mailbox.listsUnsavedBody"), [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("mobile.mailbox.listsFix"), onPress: () => router.push(`/settings/${stuck}`) },
          {
            text: t("mobile.mailbox.listsDiscard"),
            style: "destructive",
            onPress: () => {
              discardStuckWriting();
              void run(which);
            },
          },
        ]);
      else if (typeof result === "object") snack.error(result.refused);
      else if (result === "busy") snack.error(t("mobile.mailbox.busy"));
      return result === "switched" || result === "already";
    },
    [switchTo, router, dismiss],
  );
  return run;
}

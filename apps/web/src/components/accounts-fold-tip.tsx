import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { Check, ChevronDown, Plus } from "@terno/ui/icons";
import { richT } from "~/lib/i18n";
import { strong, Tip } from "./tip";
import { TipMenu, TipMenuItem, TipPicture, TipRightClick } from "./tip-picture";

/**
 * Plan 443: beside the Accounts heading the first time it's folded with none kept in view: a right-click on the
 * heading, and the menu's account ticked under the pointer. Ends once one of the window's accounts is kept, or it opens.
 */
export default function AccountsFoldTip({ example, ended }: { example: Account; ended: boolean }) {
  return (
    <Tip
      id="accounts-fold"
      anchor="#app-sidebar [data-testid=accounts-heading]"
      ended={ended}
      title={t("sidebar.accounts.tip.title")}
      body={richT("sidebar.accounts.tip.body", { b: strong })}
      picture={
        <TipPicture className="h-[132px]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex h-7 w-36 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground">
              <span className="min-w-0 flex-1 truncate">{t("sidebar.accounts")}</span>
              <ChevronDown className="size-3 -rotate-90" />
            </div>
            <TipRightClick />
          </div>
          <TipMenu className="absolute top-[36px] left-10">
            <TipMenuItem icon={<Plus />} label={t("sidebar.accounts.add")} />
            <div className="flex h-6 items-center px-2 text-xs text-muted-foreground">{t("sidebar.accounts.showWhenCollapsed")}</div>
            <TipMenuItem pointer icon={<Check />} label={example.displayName} />
          </TipMenu>
        </TipPicture>
      }
    />
  );
}

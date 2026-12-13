import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { AccountMark } from "@terno/ui/components/category-dot";
import { ContextMenu, ContextMenuCheckboxItem, ContextMenuContent, ContextMenuGroup, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuTrigger } from "@terno/ui/components/context-menu";
import { ChevronDown, Plus } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useId, useRef, useState } from "react";
import { setPinned, toggleFolded, useSidebarAccounts } from "~/lib/sidebar-accounts";
import { offerTip, retireTip } from "~/lib/tips";
import { setApp } from "~/state/app";

/**
 * Plan 443: the Accounts heading is the fold's button (still a heading, for a screen reader's jumps between sections).
 * Folded, a quiet count says how many accounts it hides. Its right-click menu (or ⇧F10) adds an account and chooses the
 * accounts shown even when it's collapsed, ticked in one go (the menu stays open).
 */
export function AccountsHeading({ accounts, hidden, controls }: { accounts: readonly Account[]; hidden: number; controls: string }) {
  const folded = useSidebarAccounts((s) => s.folded);
  const pinned = useSidebarAccounts((s) => s.pinned);
  const countId = useId();
  // Add account… moves focus to its dialog: the closing menu doesn't hand it back to the heading first
  const [handOff, setHandOff] = useState(false);
  // the heading may go while its menu is open (focus on an account swaps the sidebar): shortcuts never stay blocked
  const open = useRef(false);
  useEffect(() => () => {
    if (open.current) setApp({ menuOpen: false });
  }, []);
  const toggle = () => {
    const folding = !folded;
    void toggleFolded();
    // plan 443 §2.3: a fold that hides every account here is the moment to say how to keep some
    if (folding && !accounts.some((a) => pinned.includes(a.id))) offerTip("accounts-fold", 0);
  };
  return (
    <ContextMenu
      onOpenChange={(next) => {
        open.current = next;
        if (next) setHandOff(false);
        setApp({ menuOpen: next });
      }}
    >
      <ContextMenuTrigger data-context-menu render={<h2 className="mt-(--nav-section-gap) mb-0.5" />}>
        <button
          type="button"
          data-testid="accounts-heading"
          aria-expanded={!folded}
          aria-controls={controls}
          aria-describedby={folded && hidden > 0 ? countId : undefined}
          onClick={toggle}
          // the label on Categories' line (px-2, as SectionTitle); on hover the rows' fill, so it reads as something to press.
          // The fill (and the Tab ring) is a layer at least 26 px tall centred on the line (the owner: Lumen's height in
          // every style), so a style's short section line keeps its spacing and the label doesn't move
          className="group/heading type-section-label relative isolate flex min-h-(--nav-section-h) w-full items-center gap-1.5 px-2 text-left text-muted-foreground transition-colors outline-none before:absolute before:inset-x-0 before:top-1/2 before:-z-10 before:h-[max(100%,--spacing(6.5))] before:-translate-y-1/2 before:rounded-(--nav-radius) before:transition-colors hover:text-sidebar-foreground hover:before:bg-sidebar-hover focus-visible:before:ring-2 focus-visible:before:ring-sidebar-ring"
        >
          <span className="min-w-0 flex-1 truncate">{t("sidebar.accounts")}</span>
          {folded && hidden > 0 && (
            <span aria-hidden data-testid="accounts-hidden-count" className="tabular-nums">
              {hidden}
            </span>
          )}
          {/* open, it shows on hover or Tab focus (Categories' + does the same); folded it stays, pointing at what's hidden */}
          <ChevronDown
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 transition-[rotate,opacity] duration-base ease-motion",
              folded ? "-rotate-90" : "opacity-0 group-hover/heading:opacity-100 group-focus-reveal/heading:opacity-100",
            )}
          />
        </button>
        <span id={countId} hidden>
          {t("sidebar.accounts.hidden", { count: hidden })}
        </span>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-60" data-testid="accounts-menu" finalFocus={handOff ? false : undefined}>
        <ContextMenuItem
          data-testid="accounts-menu-add"
          onClick={() => {
            setHandOff(true);
            setApp({ dialog: "addAccount" });
          }}
        >
          <Plus />
          <span className="flex-1">{t("sidebar.accounts.add")}</span>
        </ContextMenuItem>
        {accounts.length > 0 && (
          <>
            <ContextMenuSeparator />
            <ContextMenuGroup>
              <ContextMenuLabel>{t("sidebar.accounts.showWhenCollapsed")}</ContextMenuLabel>
              {accounts.map((a) => (
                <ContextMenuCheckboxItem
                  key={a.id}
                  data-testid={`accounts-menu-pin-${a.id}`}
                  checked={pinned.includes(a.id)}
                  onCheckedChange={(on) => {
                    void setPinned(a.id, on);
                    if (on) retireTip("accounts-fold");
                  }}
                >
                  {/* the diamond in an icon's box, so names start on the Add account item's line */}
                  <span aria-hidden className="flex size-[1.15em] shrink-0 items-center justify-center">
                    <AccountMark color={a.color} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{a.displayName}</span>
                </ContextMenuCheckboxItem>
              ))}
            </ContextMenuGroup>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

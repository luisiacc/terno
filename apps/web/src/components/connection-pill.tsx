import { retryIn } from "@terno/client/account-status";
import { connectionLine } from "@terno/client/connection";
import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { cn } from "@terno/ui/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { Spinner } from "@terno/ui/components/spinner";
import { RotateCw, WifiOff } from "@terno/ui/icons";
import { useEffect, useState } from "react";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";

export { retryIn };

/** Date.now(), once a second while `active` and the page is visible (nothing ticks otherwise) */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const run = () => {
      if (timer) clearInterval(timer);
      timer = null;
      setNow(Date.now());
      if (document.visibilityState === "visible") timer = setInterval(() => setNow(Date.now()), 1000);
    };
    run();
    document.addEventListener("visibilitychange", run);
    return () => {
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [active]);
  return now;
}

/**
 * Plan 20: the sidebar says so, calmly, while an account can't reach its server (after a second
 * failure in a row, or at once when the device is offline): "Work is offline", "Retrying in 25 sec"
 * and a retry button; "Reconnecting…" while a retry runs. Nothing at all otherwise. It stays mounted
 * from offline through reconnecting, so the button keeps its focus.
 */
export function ConnectionPill() {
  const accounts = useApp((s) => s.accounts);
  if (!accounts.some((a) => a.syncState.connection)) return null;
  return <Pill accounts={accounts} />;
}

function Pill({ accounts }: { accounts: Account[] }) {
  // ticks only while a retry's countdown shows (plan 381 moved the words to @terno/client, for the phone's line too)
  const counting = connectionLine(accounts, -Infinity);
  const now = useNow(counting?.retryAt != null && !counting.reconnecting);
  const line = connectionLine(accounts, now);
  if (!line) return null;
  const { title, when, reconnecting } = line;
  return (
    <div className="flex shrink-0" data-testid="connection-pill" data-state={reconnecting ? "reconnecting" : "offline"}>
      <div className="flex min-w-0 flex-1 items-center gap-2 rounded-2xl border border-sidebar-border py-1 pr-1 pl-2.5 text-xs">
        {reconnecting ? <Spinner className="size-3.5 text-sidebar-muted" aria-hidden /> : <WifiOff className="size-3.5 shrink-0 text-sidebar-muted" aria-hidden />}
        <div className="min-w-0 flex-1 leading-tight">
          {/* a screen reader hears the state when it changes, never the countdown */}
          <p role="status" className="truncate font-medium text-sidebar-foreground" data-testid="connection-label">
            {title}
          </p>
          {when && (
            <p aria-hidden className="truncate text-sidebar-muted" data-testid="connection-when">
              {when}
            </p>
          )}
        </div>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                surface="sidebar"
                size="icon-sm"
                className={cn("shrink-0", reconnecting ? "text-sidebar-muted" : "text-sidebar-foreground")}
                aria-label={t("connection.retryNow")}
                aria-disabled={reconnecting}
                data-testid="connection-retry"
                onClick={() => {
                  if (!reconnecting) void client.call("sync.now", {}).catch(() => {});
                }}
              />
            }
          >
            <RotateCw />
          </TooltipTrigger>
          <TooltipContent>{t("connection.retryNow")}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}

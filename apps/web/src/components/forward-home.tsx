import type { ForwardHomeState, ForwardRuleKind } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { useId, useState } from "react";
import { forwardHere, moveHome, ruleState, takeOver, takeOverForwards, turnedOnFrom, turnOnHere, useForwardSync, whoOf } from "~/lib/forward-sync";
import { whenDate } from "~/lib/when";
import { useApp } from "~/state/app";

/** the picker's value for this Mac */
const SELF = "self";

/**
 * Plan 321 §8, in a forward's dialog (a category's, a filter's): where the account's forwards are sent from and, on that
 * device, the picker of the account's other devices ("Choose the device that's on most"); elsewhere "Change this on
 * {device}". With them, what syncing says of this rule: turned on from another device and waiting for this Mac's yes,
 * too long to sync, a home away to take over, a home holding its queue, syncing off here, and forwards sync managed
 * that don't go from here while this Mac doesn't sync ("Forward from this Mac too", with its warning). Nothing while
 * this Mac never synced (plan 116 as it is).
 */
export function ForwardHome({ rule }: { rule: { kind: ForwardRuleKind; id: number } | null }) {
  const state = useForwardSync((s) => s.state);
  const accounts = useApp((s) => s.accounts);
  const r = rule ? ruleState(state, rule.kind, rule.id) : undefined;
  const homes = state.accounts.filter((a) => a.home || a.away || a.notHere);
  const asked = r && r.unapproved.length > 0 ? r : null;
  if (!state.localOnly && !homes.length && !r?.tooLarge && !asked) return null;
  const many = homes.length > 1;
  return (
    <div className="flex flex-col gap-2 border-t border-border/60 pt-3 text-xs text-muted-foreground" data-testid="forward-home">
      {asked && (
        <div className="flex flex-col items-start gap-1.5" data-testid="forward-home-turn-on">
          <p>{t("forward.sync.turnOnHere", { category: asked.name, to: whoOf(asked.to), device: turnedOnFrom(asked) })}</p>
          <Button size="xs" variant="outline" data-testid="forward-home-turn-on-button" onClick={() => void turnOnHere(asked)}>
            {t("forward.sync.turnOnHereAction")}
          </Button>
        </div>
      )}
      {homes.map((h) => (
        <HomeLine key={h.accountId} home={h} account={many ? (accounts.find((a) => a.id === h.accountId)?.email ?? null) : null} />
      ))}
      {r?.tooLarge && <p data-testid="forward-home-too-large">{t("forward.sync.tooLarge")}</p>}
      {state.localOnly && <p data-testid="forward-home-local">{t("forward.sync.localOnly")}</p>}
    </div>
  );
}

function HomeLine({ home, account }: { home: ForwardHomeState; account: string | null }) {
  const busy = useForwardSync((s) => s.busy.has(home.accountId));
  const [moving, setMoving] = useState<string | null>(null);
  const pickerId = useId();
  const away = home.away;
  const carried = away && takeOverForwards(away);
  return (
    <div className="flex flex-col gap-1.5" data-testid="forward-home-account" data-account-id={home.accountId}>
      {account && <p className="font-medium text-foreground">{account}</p>}
      {home.notHere ? (
        <div className="flex flex-col items-start gap-1.5">
          <p data-testid="forward-home-not-here">
            {t("forward.sync.notHere")} {t("forward.sync.localOnly")}
          </p>
          <Button size="xs" variant="outline" disabled={busy} data-testid="forward-home-here" onClick={() => void forwardHere(home.accountId)}>
            {t("forward.sync.forwardHere")}
          </Button>
        </div>
      ) : away ? (
        <div className="flex flex-col items-start gap-1.5">
          <p data-testid="forward-home-away">
            {away.since !== null ? t("forward.sync.away", { device: away.device ?? t("forward.sync.anotherDevice"), time: whenDate(away.since) }) : t("forward.sync.awayNoTime", { device: away.device ?? t("forward.sync.anotherDevice") })}
          </p>
          {/* plan 426: what taking it over forwards from here, as the notice says */}
          {carried && <p data-testid="forward-home-away-forwards">{carried}</p>}
          <Button size="xs" variant="outline" disabled={busy} data-testid="forward-home-take" onClick={() => void takeOver(home)}>
            {t("forward.sync.takeOver")}
          </Button>
        </div>
      ) : home.home?.self ? (
        <>
          <p data-testid="forward-home-line">{moving ? t("forward.sync.moving", { device: moving }) : t(home.devices.length > 0 ? "forward.sync.homeSelf" : "forward.sync.homeSelfOnly")}</p>
          {home.holding && <p data-testid="forward-home-holding">{t("forward.sync.holding")}</p>}
          {home.devices.length > 0 && (
            <div className="flex items-center justify-between gap-3">
              <label htmlFor={pickerId} className="text-foreground">{t("forward.sync.picker")}</label>
              <Select
                value={SELF}
                items={[{ value: SELF, label: t("devices.thisMac") }, ...home.devices.map((d) => ({ value: d.installId, label: d.name }))]}
                disabled={busy}
                onValueChange={(value) => {
                  const to = home.devices.find((d) => d.installId === value);
                  if (!to) return;
                  setMoving(to.name);
                  void moveHome(home.accountId, to).finally(() => setMoving(null));
                }}
              >
                <SelectTrigger id={pickerId} size="sm" className="min-w-36" data-testid="forward-home-picker">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SELF}>{t("devices.thisMac")}</SelectItem>
                  {home.devices.map((d) => (
                    <SelectItem key={d.installId} value={d.installId} data-testid="forward-home-device">
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </>
      ) : (
        home.home && (
          <p data-testid="forward-home-line">
            {t("forward.sync.homeOther", { device: home.home.device ?? t("forward.sync.anotherDevice") })} {t("forward.sync.changeOn", { device: home.home.device ?? t("forward.sync.anotherDevice") })}
          </p>
        )
      )}
    </div>
  );
}

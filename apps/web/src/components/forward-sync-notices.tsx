import { formatList, t } from "@terno/i18n";
import type { Address } from "@terno/core";
import { Announcement } from "@terno/ui/components/announcement";
import { Button } from "@terno/ui/components/button";
import { Forward } from "@terno/ui/icons";
import { answerTakeOver, askedHere, putOffTurnOn, takeOver, turnedOnFrom, turnOnHere, useForwardSync, whoOf } from "~/lib/forward-sync";
import { reminderTime, whenDate } from "~/lib/when";
import { useApp } from "~/state/app";

/** plan 426: the addresses themselves (a name in a synced rule is anyone's to choose) */
const addressesOf = (to: readonly Address[]) => (to.length > 1 ? t("forward.toMany", { name: to[0]!.email, count: to.length - 1 }) : (to[0]?.email ?? ""));

/** a stretch within one day says its day once: "Tue, Nov 3, 10:00 AM to 11:00 AM" */
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/**
 * Plan 321 §8: forwarding's questions where categories and filters sync, in the cap question's place above the list (in
 * every view: forwarding isn't the Inbox's alone), each until it's answered: a home away a day ("Send them from this
 * Mac"), what a take-over couldn't be sure went out ("Forward them" / "Leave them"), and a forward turned on from another
 * device for an account this Mac holds ("Turn it on here?", which can wait: Not now). The forward dialog says the same.
 */
export function ForwardSyncNotices() {
  const state = useForwardSync((s) => s.state);
  const later = useForwardSync((s) => s.later);
  const busy = useForwardSync((s) => s.busy);
  const accounts = useApp((s) => s.accounts);
  const account = (id: number) => (accounts.length > 1 ? accounts.find((a) => a.id === id)?.email : undefined);
  const other = (device: string | null) => device ?? t("forward.sync.anotherDevice");
  return (
    <>
      {state.accounts.map((h) => {
        const away = h.away;
        if (!away) return null;
        const email = account(h.accountId);
        // plan 426: what taking it over forwards from here, named before the person takes it
        const forwards = away.forwards.length ? t("forward.sync.awayForwards", { list: formatList(away.forwards.map((f) => t("forward.sync.awayForward", { category: f.name, to: addressesOf(f.to) }))) }) : null;
        const description = [email && t("forward.sync.awayAccount", { account: email }), forwards].filter(Boolean).join(" · ");
        return (
          <Announcement
            key={`away-${h.accountId}`}
            role="group"
            data-testid="forward-takeover"
            icon={<Forward />}
            title={away.since !== null ? t("forward.sync.away", { device: other(away.device), time: whenDate(away.since) }) : t("forward.sync.awayNoTime", { device: other(away.device) })}
            description={description || undefined}
            actions={
              <Button size="xs" variant="outline" disabled={busy.has(h.accountId)} data-testid="forward-takeover-take" onClick={() => void takeOver(h)}>
                {t("forward.sync.takeOver")}
              </Button>
            }
          />
        );
      })}
      {state.accounts.map((h) => {
        const unsure = h.unsure;
        if (!unsure) return null;
        const email = account(h.accountId);
        return (
          <Announcement
            key={`unsure-${h.accountId}`}
            role="group"
            data-testid="forward-unsure"
            icon={<Forward />}
            title={t("forward.sync.unsure", { count: unsure.count, from: whenDate(unsure.from), to: sameDay(unsure.from, unsure.to) ? reminderTime(unsure.to) : whenDate(unsure.to), device: other(unsure.device) })}
            description={email && t("forward.sync.awayAccount", { account: email })}
            actions={
              <>
                <Button size="xs" variant="outline" disabled={busy.has(h.accountId)} data-testid="forward-unsure-forward" onClick={() => void answerTakeOver(h.accountId, true)}>
                  {t("forward.sync.forwardThem")}
                </Button>
                <Button size="xs" variant="ghost" disabled={busy.has(h.accountId)} data-testid="forward-unsure-leave" onClick={() => void answerTakeOver(h.accountId, false)}>
                  {t("forward.sync.leaveThem")}
                </Button>
              </>
            }
          />
        );
      })}
      {askedHere(state, later).map((r) => (
        <Announcement
          key={`turn-on-${r.kind}-${r.id}`}
          role="group"
          data-testid="forward-turn-on"
          icon={<Forward />}
          title={t("forward.sync.turnOnHere", { category: r.name, to: whoOf(r.to), device: turnedOnFrom(r) })}
          actions={
            <Button size="xs" variant="outline" data-testid="forward-turn-on-button" onClick={() => void turnOnHere(r)}>
              {t("forward.sync.turnOnHereAction")}
            </Button>
          }
          onClose={() => putOffTurnOn(r)}
          closeLabel={t("forward.sync.turnOnHereLater")}
          closeProps={{ "data-testid": "forward-turn-on-later" }}
        />
      ))}
    </>
  );
}

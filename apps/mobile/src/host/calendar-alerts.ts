import { noticeTarget } from "@terno/client/notice-target";
import type { RpcLike } from "@terno/client/rpc";
import { noticeText } from "@terno/core";
import type { LifecyclePort } from "./lifecycle-native";
import type { NoticeData } from "./notices";

/**
 * Plan 475 stage 5: the Calendar's alerts while the phone is behind other apps, where no timer of Terno's runs and nothing
 * is polled. As the app leaves, the backend hands over the alerts coming due (`calendar.handOff`), each is given to iOS
 * for its moment, and the backend hears iOS has them (`calendar.handed`: suspended before that, it says them itself, so
 * one is said twice at worst, never lost); as it comes back, those still waiting are taken away and the backend says them again itself
 * (`calendar.takeBack`), counting what iOS showed meanwhile as said. Plain TS over the module's port, tested under Node.
 */

/** iOS keeps 64 waiting notifications for an app: the rest is room for anything else that waits */
export const ALERTS_HANDED = 48;
/** a handed alert's id begins so (the backend's `calendar-…`); nothing else of Terno's does */
const PREFIX = "calendar-";

export interface CalendarAlertsDeps {
  /** yours' connection while it's open (the sample mail has no alerts); null otherwise. Never opens one */
  open(): RpcLike | null;
  /** yours' connection once it's open (opening it if nothing is: the app is coming back); null while the sample mail is */
  opened(): Promise<RpcLike | null>;
  log?(message: string, error: unknown): void;
}

export interface CalendarAlerts {
  /** the app went behind other apps: what's coming due is iOS's to show */
  left(): Promise<void>;
  /** the app is in front again: the alerts are the backend's again */
  back(): Promise<void>;
}

export function calendarAlerts(port: Pick<LifecyclePort, "post" | "pending" | "removePending">, deps: CalendarAlertsDeps): CalendarAlerts {
  const failed = (what: string) => (error: unknown) => deps.log?.(`[calendar alerts] ${what}`, error);
  /** one at a time, in the order the app went and came: a quick return never leaves an older hand-off behind */
  let turn: Promise<void> = Promise.resolve();
  const inTurn = (work: () => Promise<void>) => (turn = turn.then(work).catch(failed("turn")));

  /** what was handed and still waits, taken away */
  const takeAway = async () => {
    const ids = (await port.pending()).filter((id) => id.startsWith(PREFIX));
    if (ids.length) port.removePending(ids);
  };

  return {
    left: () =>
      inTurn(async () => {
        const rpc = deps.open();
        if (!rpc) return;
        const { alerts, upTo } = await rpc.call("calendar.handOff", { max: ALERTS_HANDED });
        // a hand-off before this one (the app wasn't brought back in between: a relaunch) is replaced, never added to
        await takeAway();
        let posted = 0;
        for (const a of alerts) {
          const text = noticeText(a.notice);
          const data: NoticeData = { target: noticeTarget(a.notice) };
          await port.post({ id: a.id, title: text.title, subtitle: text.subtitle, body: text.body, thread: "calendar", category: "", data: JSON.stringify(data), at: a.at }).then(() => posted++, failed("post"));
        }
        // only what iOS took is its own: one it refused is said by the backend when it comes due
        if (posted && posted === alerts.length) await rpc.call("calendar.handed", { upTo });
      }),
    back: () =>
      inTurn(async () => {
        // iOS keeps what it hasn't shown yet: taken away first, so nothing is said twice
        await takeAway();
        const rpc = await deps.opened();
        if (rpc) await rpc.call("calendar.takeBack", {});
      }),
  };
}

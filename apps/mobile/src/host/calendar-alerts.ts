import { noticeTarget } from "@terno/client/notice-target";
import type { RpcLike } from "@terno/client/rpc";
import { noticeText } from "@terno/core";
import type { LifecyclePort } from "./lifecycle-native";
import type { NoticeData } from "./notices";

/**
 * Plan 475 stage 5: the Calendar's alerts while the phone is behind other apps, where no timer of Terno's runs and nothing
 * is polled. As the app leaves, the backend hands over the alerts coming due (`calendar.handOff`), each is given to iOS
 * for its moment, and the backend hears which iOS has (`calendar.handed`: suspended before that, it says them itself, so
 * one is said twice at worst, never lost). While it's away, a change to the calendar (a check behind other apps brought or
 * moved an event) hands them over again, and so does a check behind other apps as it ends (a cold launch for one never
 * went behind others: it starts listening there). A hand-off replaces the last one in place: what's still to come stays
 * with iOS throughout. As it comes back, once the backend is ready, those still waiting are taken away and the backend
 * says them itself (`calendar.takeBack`), counting what iOS showed meanwhile as said. Plain TS over the module's port,
 * tested under Node.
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
  /** the clock (a test's) */
  now?(): number;
  log?(message: string, error: unknown): void;
}

export interface CalendarAlerts {
  /** the app went behind other apps: what's coming due is iOS's to show, and stays so as the calendar changes */
  left(): Promise<void>;
  /**
   * A check behind other apps is ending (iOS's refresh, warm or cold): what it brought or moved is iOS's too, within
   * `withinMs` of the refresh's time. True when handed in time.
   */
  checked(withinMs: number): Promise<boolean>;
  /** the app is in front again: the alerts are the backend's again */
  back(): Promise<void>;
}

export function calendarAlerts(port: Pick<LifecyclePort, "post" | "pending" | "removePending">, deps: CalendarAlertsDeps): CalendarAlerts {
  const failed = (what: string) => (error: unknown) => deps.log?.(`[calendar alerts] ${what}`, error);
  /** one at a time, in the order the app went and came: a quick return never leaves an older hand-off behind */
  let turn: Promise<void> = Promise.resolve();
  const inTurn = (work: () => Promise<void>) => (turn = turn.then(work).catch(failed("turn")));
  /** while the app is away: the calendar's changes heard (to hand off again), and whether a hand-off for them waits */
  let away: (() => void) | null = null;
  let again = false;

  /** what was handed and still waits, taken away: which, and when that was read (anything due before and not among them iOS showed) */
  const takeAway = async (): Promise<{ at: number; pending: string[] }> => {
    const at = deps.now?.() ?? Date.now();
    const pending = (await port.pending()).filter((id) => id.startsWith(PREFIX));
    if (pending.length) port.removePending(pending);
    return { at, pending };
  };

  const handOff = async (rpc: RpcLike) => {
    const { alerts } = await rpc.call("calendar.handOff", { max: ALERTS_HANDED });
    // a hand-off before this one (a relaunch, a change while away) is replaced, never added to: what it had that this one
    // leaves out goes; the rest is posted again under the same ids, which iOS replaces in place, so a phone suspended
    // mid-way never leaves an alert still to come with no one to show it (Astra's verification of the phone tab's fixes, #6)
    const kept = new Set(alerts.map((a) => a.id));
    const gone = (await port.pending()).filter((id) => id.startsWith(PREFIX) && !kept.has(id));
    if (gone.length) port.removePending(gone);
    let posted = 0;
    for (const a of alerts) {
      const text = noticeText(a.notice);
      const data: NoticeData = { target: noticeTarget(a.notice) };
      await port.post({ id: a.id, title: text.title, subtitle: text.subtitle, body: text.body, thread: "calendar", category: "", data: JSON.stringify(data), at: a.at }).then(() => posted++, failed("post"));
    }
    // only what iOS took is its own: one it refused is said by the backend when it comes due
    if (posted && posted === alerts.length) await rpc.call("calendar.handed", { alerts: alerts.map(({ id, at }) => ({ id, at })) });
  };

  /**
   * Behind other apps: the calendar's changes are heard first, then the alerts are handed off, so one made while that
   * hand-off reads or posts brings another after it (Astra's verification of the phone tab's fixes, #5). Changes that
   * arrive together bring one.
   */
  const behind = async () => {
    const rpc = deps.open();
    if (!rpc) return;
    away?.();
    const off = rpc.on("calendar", () => {
      if (again) return;
      again = true;
      void inTurn(async () => {
        again = false;
        if (away === off) await handOff(rpc);
      });
    });
    away = off;
    await handOff(rpc);
  };

  return {
    left: () => inTurn(behind),
    checked: (withinMs) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), withinMs)));
      let handed = false;
      const work = inTurn(async () => {
        await behind();
        handed = true;
      }).then(() => handed);
      return Promise.race([work, late]).finally(() => clearTimeout(timer));
    },
    back: () =>
      inTurn(async () => {
        away?.();
        away = null;
        // the backend first (the mailbox may still be opening): until it can take them back, iOS keeps showing what it
        // holds, so none is taken away unsaid (Astra's review of stage 5's phone tab, #3); with the sample mail open, they stay iOS's
        const rpc = await deps.opened();
        if (!rpc) return;
        await rpc.call("calendar.takeBack", await takeAway());
      }),
  };
}

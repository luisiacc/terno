import { AppState } from "react-native";
import { mailbox } from "../rpc";
import { phoneWakes } from "./push";
import { backgroundChecks, POST_MS } from "./background";
import { calendarAlerts } from "./calendar-alerts";
import { phoneMailboxFiles } from "./connect";
import { lifecycleNative } from "./lifecycle-native";
import { answerResponse, storeFind, tapTarget, type FindAlert, type FindMessage } from "./notices";
import { notices, noticeOpen } from "./phone-notices";
import { notedPort, refreshWake, wakeRecord } from "./wake-record";

/**
 * Plan 381: the phone's lifecycle, installed by the entry (index.ts) before any screen: a cold launch for a refresh or a
 * notification's action renders nothing, so the listeners can't wait for React. What iOS handed over before they were on
 * comes once they are (`ready`). Nothing here on Android until its module (§1), nor without the module (Expo Go).
 */
export function installLifecycle(): void {
  const port = lifecycleNative();
  if (!port || !notices) return;
  const attention = notices;
  // plan 540 stage 0: each wake's beginning and end, for the details the person can copy
  const noted = notedPort(port);
  const log = (message: string, error: unknown) => console.warn(message, error);
  const active = () => AppState.currentState === "active";

  /** yours, opened if nothing is (a cold launch), never switched to: null while the sample mail is open */
  const yours = async () => {
    mailbox.boot();
    const open = await mailbox.opened();
    if (open?.which !== "mail") return null;
    await open.engine.startMail();
    return open.engine;
  };
  /** where a notification's message is in yours now (null: gone, or yours isn't open) */
  const find: FindMessage = async (ref) => {
    const engine = await yours();
    return engine ? storeFind(engine.store)(ref) : null;
  };

  /** plan 540 stage 3: where another device's alert is about, once yours is open; a sweep never opens or checks a mailbox */
  const findAlert: FindAlert = async ({ holds, ref }, sync) => {
    const { engine, which } = mailbox.get();
    if (!sync && (engine !== "ready" || which !== "mail")) return null;
    return (await yours())?.backend.alertTarget(holds, ref, sync ? new AbortController().signal : AbortSignal.abort()) ?? null;
  };
  attention.findAlerts(findAlert);

  // plan 475 stage 5: the Calendar's alerts are iOS's while the app is behind other apps, yours' only
  const alerts = calendarAlerts(port, {
    open: () => {
      const m = mailbox.get();
      return m.engine === "ready" && m.which === "mail" ? m.client : null;
    },
    opened: async () => ((await yours()) ? mailbox.get().client : null),
    log,
  });

  const checks = backgroundChecks(noted, {
    active,
    // the open one's; while none is open (a cold launch), the one that will be (`mailbox.json`)
    which: () => (mailbox.get().engine === "opening" ? phoneMailboxFiles.readOpen() : mailbox.get().which),
    client: () => mailbox.get().client,
    boot: () => mailbox.boot({ retryFailedMail: true }),
    opened: async () => {
      const open = await mailbox.opened();
      if (!open) return null;
      await open.engine.startMail();
      const { backend, store } = open.engine;
      return { which: open.which, mailbox: { hasAccounts: async () => (await store.accounts.list()).length > 0, check: (until, signal) => backend.backgroundCheck({ until, signal }) } };
    },
    posted: (withinMs) => attention.posted(withinMs),
    alerts: (withinMs) => alerts.checked(withinMs),
    now: () => performance.now(),
    wall: () => Date.now(),
    log,
  });

  const wakes = phoneWakes(noted, {
    active,
    which: () => (mailbox.get().engine === "opening" ? phoneMailboxFiles.readOpen() : mailbox.get().which),
    async pull(signal, kind, left) {
      mailbox.boot({ retryFailedMail: true });
      const open = await mailbox.opened();
      if (open?.which !== "mail" || signal.aborted || active() || !open.engine.online()) return "idle";
      const { backend, store } = open.engine;
      const mail = kind === "mail";
      const phase = mail ? AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(5000, left() - 12000)))]) : signal;
      const updated = await backend.decisionWake(phase);
      const hint = mail && !signal.aborted && left() > 11000
        ? await backend.mailHint(AbortSignal.any([signal, AbortSignal.timeout(2500)])).catch(() => null) : null;
      if (!signal.aborted && updated === "updated") await attention.sweepReminders(new Set((await store.reminders.list()).filter((r) => r.dueAt <= Date.now()).map((r) => r.threadId)));
      if (hint !== null && left() > 9500 && !signal.aborted && !active() && mailbox.get().which === "mail") {
        await open.engine.startMail();
        if (!signal.aborted && !active()) {
          const check = await backend.backgroundCheck({ until: performance.now() + left() - POST_MS, signal, hint });
          if (check.updated) return "updated";
          if (!check.finished && updated !== "updated") return "failed";
        }
      }
      return updated;
    },
    alerts: (ms) => alerts.checked(ms),
    posted: (ms) => attention.posted(ms),
  });
  port.addListener("phonePush", (e) => {
    wakeRecord.begin(e.id, e.kind, e.at);
    void wakes.push(e);
  });
  attention.categories();
  port.addListener("refresh", (e) => {
    wakeRecord.begin(refreshWake(e.id), "refresh", e.at);
    void checks.refresh(e);
  });
  port.addListener("refreshExpired", (e) => {
    wakeRecord.end(refreshWake(e.id), "expired");
    checks.expired(e.id);
  });
  port.addListener("response", (e) => {
    void answerResponse(e, port, {
      // where it opens is read once yours is on the screen (a tap while the sample mail is open switches first)
      open: (data) => noticeOpen.set({ resolve: () => tapTarget(data, find, findAlert) }),
      find,
      async act(threadId, action) {
        const engine = await yours();
        if (!engine) return;
        // a check may have left the ops quiet as it ended: this one goes now, while iOS holds the app awake for it
        engine.backend.resumeBehind();
        await mailbox.get().client.call("threads.act", { threadIds: [threadId], action });
        // and nothing is left talking to a server when iOS suspends the app again (only while it's away)
        await engine.backend.quietForBackground(3000);
      },
      async copied(messageId) {
        await (await yours())?.backend.codeCopied(messageId);
      },
      sweepThreads: (ids) => attention.sweepThreads(ids),
      log,
    });
  });

  /** iOS's answer last read: the badge is written again once it lets Terno badge (Astra's review, 14) */
  let permission: string | null = null;
  const permissionRead = () =>
    void port.permission().then((p) => {
      const could = permission === "granted" || permission === "provisional";
      permission = p;
      if (!could && (p === "granted" || p === "provisional")) attention.reapplyBadge();
    }, () => {});
  permissionRead();

  let was = AppState.currentState;
  AppState.addEventListener("change", (state) => {
    if (state === was) return;
    was = state;
    if (state === "background") {
      void checks.left();
      void alerts.left();
    }
    if (state === "active") {
      wakes.cancel();
      void alerts.back();
      // a code past its end goes (Notification Center keeps it until it's taken away)
      void attention.sweepCodes();
      // the permission may have been given in iOS Settings meanwhile
      permissionRead();
    }
  });

  // the sample mail notifies nothing: what yours posted goes as it opens, the badge with it
  let shown = mailbox.get().which;
  mailbox.subscribe(() => {
    const { which, engine } = mailbox.get();
    if (engine !== "ready" || which === shown) return;
    shown = which;
    if (which === "demo") {
      checks.cancel();
      wakes.cancel();
      void attention.clear();
    }
  });

  // a launch in front: what an earlier run handed iOS is taken back (one for a refresh behind other apps leaves it there)
  if (active()) void alerts.back();

  port.ready();
}

import { AppState } from "react-native";
import { mailbox } from "../rpc";
import { backgroundChecks } from "./background";
import { phoneMailboxFiles } from "./connect";
import { lifecycleNative } from "./lifecycle-native";
import { answerResponse } from "./notices";
import { notices, noticeOpen } from "./phone-notices";

/**
 * Plan 381: the phone's lifecycle, installed by the entry (index.ts) before any screen: a cold launch for a refresh or a
 * notification's action renders nothing, so the listeners can't wait for React. What iOS handed over before they were on
 * comes once they are (`ready`). Nothing here on Android until its module (§1), nor without the module (Expo Go).
 */
export function installLifecycle(): void {
  const port = lifecycleNative();
  if (!port || !notices) return;
  const attention = notices;
  const log = (message: string, error: unknown) => console.warn(message, error);
  const active = () => AppState.currentState === "active";

  /** yours, opened if nothing is (a cold launch), never switched to: null while the sample mail is open */
  const yours = async () => {
    mailbox.boot();
    const open = await mailbox.opened();
    return open?.which === "mail" ? open.engine : null;
  };

  const checks = backgroundChecks(port, {
    active,
    // the open one's; while none is open (a cold launch), the one that will be (`mailbox.json`)
    which: () => (mailbox.get().engine === "ready" ? mailbox.get().which : phoneMailboxFiles.readOpen()),
    boot: () => mailbox.boot(),
    opened: async () => {
      const open = await mailbox.opened();
      if (!open) return null;
      const { backend, store } = open.engine;
      return { which: open.which, mailbox: { hasAccounts: async () => (await store.accounts.list()).length > 0, check: (until) => backend.backgroundCheck({ until }) } };
    },
    now: () => performance.now(),
    log,
  });

  attention.categories();
  port.addListener("refresh", (e) => void checks.refresh(e.id));
  port.addListener("refreshExpired", (e) => checks.expired(e.id));
  port.addListener("response", (e) => {
    void answerResponse(e, port, {
      open: (target) => noticeOpen.set(target),
      async act(threadId, action) {
        const engine = await yours();
        if (!engine) return;
        // a check may have left the ops quiet as it ended: this one goes now, while iOS holds the app awake for it
        engine.backend.resume();
        await mailbox.get().client.call("threads.act", { threadIds: [threadId], action });
        // and nothing is left talking to a server when iOS suspends the app again
        if (!active()) await engine.backend.quiesce(3000);
      },
      async copied(messageId) {
        await (await yours())?.backend.codeCopied(messageId);
      },
      sweepThreads: (ids) => attention.sweepThreads(ids),
      log,
    });
  });

  let was = AppState.currentState;
  AppState.addEventListener("change", (state) => {
    if (state === was) return;
    was = state;
    if (state === "background") void checks.left();
    // a code past its end goes (Notification Center keeps it until it's taken away)
    if (state === "active") void attention.sweepCodes();
  });

  // the sample mail notifies nothing: what yours posted goes as it opens, the badge with it
  let shown = mailbox.get().which;
  mailbox.subscribe(() => {
    const { which, engine } = mailbox.get();
    if (engine !== "ready" || which === shown) return;
    shown = which;
    if (which === "demo") {
      port.cancel();
      void attention.clear();
    }
  });

  port.ready();
}

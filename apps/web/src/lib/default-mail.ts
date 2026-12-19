import { t } from "@terno/i18n";
import { create } from "zustand";
import type { DefaultMailState } from "~/desktop";
import { useList } from "~/state/list";
import { getApp, useApp } from "~/state/app";
import { setupShown, useSetup } from "./first-run";
import { dismissSnack, snack, useSnack } from "./snack";

/**
 * Plan 313: Terno as the default email app (macOS). Main reads and changes it (LaunchServices); the system may ask the
 * user to confirm (Use / Keep) once the call has returned, so after asking the state is read again when the window is
 * back in front. Settings → General shows it (and Settings' find, so it's read at boot); once per install, after the
 * first mail shows, a snack asks.
 */
export const useDefaultMail = create<{ state: DefaultMailState | null }>(() => ({ state: null }));

type Bridge = NonNullable<NonNullable<Window["ternoDesktop"]>["defaultMail"]>;
/** e2e (render-probe builds): a stand-in for main */
let testBridge: Bridge | null = null;
const bridge = (): Bridge | undefined => testBridge ?? (typeof window === "undefined" ? undefined : window.ternoDesktop?.defaultMail);

/** e2e (render-probe builds): a stand-in for main, so Settings' row and the question can be driven on the web build. */
export function setDefaultMailBridgeForTests(fake: Bridge): void {
  testBridge = fake;
  startDefaultMail();
}

/** The state now (null: not a desktop that has it, or main didn't answer). */
export async function readDefaultMail(): Promise<DefaultMailState | null> {
  const b = bridge();
  if (!b) return null;
  try {
    const state = await b.state();
    useDefaultMail.setState({ state });
    return state;
  } catch {
    return null;
  }
}

/**
 * Make Terno the default. Done: said. Refused by LaunchServices: said, with where else to do it. Asked of the user by the
 * system: the window's next return to the front reads it once, and says it only if it's done then (Keep says nothing:
 * the row shows the truth).
 */
export async function makeDefaultMail(): Promise<void> {
  const b = bridge();
  if (!b) return;
  // listening from before the call: the system's dialog can come and go before main's answer is handled
  let returned = false;
  const back = () => {
    returned = true;
  };
  window.addEventListener("focus", back);
  let result: Awaited<ReturnType<typeof b.make>> = null;
  try {
    result = await b.make();
  } catch {
    result = null;
  }
  window.removeEventListener("focus", back);
  if (result) useDefaultMail.setState({ state: result.state });
  if (!result?.ok) return void snack.error(t("defaultMail.failed"), { description: t("defaultMail.failedHint") });
  if (result.state.isDefault) return void snack.success(t("defaultMail.made"));
  const readOnce = () => {
    window.removeEventListener("focus", readOnce);
    void readDefaultMail().then((state) => state?.isDefault && snack.success(t("defaultMail.made")));
  };
  if (returned) readOnce();
  else window.addEventListener("focus", readOnce);
}

export const OFFERED_KEY = "terno:default-mail-offered";
export const OFFER_ID = "default-mail-offer";
/** the mail lands first, the question after */
export const OFFER_DELAY_MS = 1500;
const OFFER_MS = 12_000;

function offered(): boolean {
  try {
    return localStorage.getItem(OFFERED_KEY) === "1";
  } catch {
    // storage that can't be read: never ask (asking every launch would be worse than never)
    return true;
  }
}

function markOffered(): void {
  try {
    localStorage.setItem(OFFERED_KEY, "1");
  } catch {
    /* asked in this window; Settings still has the row */
  }
}

/**
 * the question can be seen: mail is showing with an account connected, nothing over it (plan 498: nor the setup, whose
 * last step comes after the account, nor the welcome after buying Pro in it), the window visible
 */
const canAsk = (): boolean => {
  const app = getApp();
  return app.accounts.length > 0 && app.dialog === null && !setupShown() && !app.plan.purchase?.welcome && useList.getState().items.length > 0 && (typeof document === "undefined" || document.visibilityState === "visible");
};

/**
 * At the end of boot (desktop): the state, read once for Settings; then, once per install (the mark is shared by every
 * window), after the first mail shows, "Open email links in Terno?". Not where it can't be (main says: a packaged Mac
 * app on the user's own profile), not when it already is. It counts as asked only once it's on screen (a queued snack can be dropped); answered,
 * closed or left to run out, it doesn't come back. Returns a stop for what it waits on.
 */
export function startDefaultMail(): () => void {
  let stopped = false;
  const offs: (() => void)[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    stopped = true;
    for (const off of offs.splice(0)) off();
    if (timer) clearTimeout(timer);
    timer = null;
  };
  if (!bridge()) return stop;
  void readDefaultMail().then((state) => {
    if (stopped || !state?.can || offered()) return;
    if (state.isDefault) return markOffered();
    const ask = () => {
      timer = null;
      if (stopped || offered() || useDefaultMail.getState().state?.isDefault) return stop();
      // something came over the mail during the pause: wait for it to clear
      if (!canAsk()) return;
      for (const off of offs.splice(0)) off();
      // on screen: asked (a later window finds the mark); another window asked first: this one goes unseen
      offs.push(useSnack.subscribe((s) => {
        if (s.current?.id !== OFFER_ID) return;
        stop();
        if (offered()) return dismissSnack(OFFER_ID);
        markOffered();
      }));
      snack({
        id: OFFER_ID,
        message: t("defaultMail.offer.title"),
        description: t("defaultMail.offer.body"),
        action: { label: t("defaultMail.offer.make"), onClick: () => void makeDefaultMail() },
        secondary: { label: t("defaultMail.offer.later"), onClick: () => {} },
        duration: OFFER_MS,
        background: true,
      });
    };
    const check = () => {
      if (stopped || timer || !canAsk()) return;
      timer = setTimeout(ask, OFFER_DELAY_MS);
    };
    // the first rows may already be there (boot waits for the first list), or come with a sync; an account connecting
    // or a dialog closing changes the app, not the rows; the setup closing, its own state; a window coming back from hidden changes neither
    document.addEventListener("visibilitychange", check);
    offs.push(useList.subscribe(check), useApp.subscribe(check), useSetup.subscribe(check), () => document.removeEventListener("visibilitychange", check));
    check();
  });
  return stop;
}

import { PAIR_CODE_DIGITS, type DevicesState, type Plan, type PlanState } from "@terno/core";
import { localeTag, t, type Key } from "@terno/i18n";
import type { RpcLike } from "./rpc";

/**
 * Plan 298 and 320, for every host (plan 380 §3): signing in to Terno Pro and the account's devices, as the backend
 * answers them. Every answer is the backend's plan or devices state, handed to the host's `apply` as its event would be;
 * a refusal comes back as what to say (the backend's words, already plain), never thrown.
 */

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** a refused answer that still carries the plan as it is now (a wrong code still signed in, or still didn't) */
function planOf(error: unknown): PlanState | null {
  return (error as { details?: { state?: PlanState } } | null)?.details?.state ?? null;
}

export interface ProAccount {
  /** a code to the Terno account's address (the owner's unless another is given); where it went, or why not */
  sendCode(email?: string): Promise<{ email: string; device?: true } | { error: string }>;
  /** the 6-digit code, for the address it was sent to; why not, else null */
  verifyCode(code: string, email?: string): Promise<string | null>;
  /** plan 320, the one-code design (A): the 8 digits another device of that account shows */
  deviceCode(code: string): Promise<string | null>;
  /**
   * Plan 304: while a code field is open, the backend watches the owner's mailbox for the code just sent. The listener
   * is attached before the watch starts; the returned stop removes it and ends the watch. `onWatching` says whether
   * anything is watched for (false too once the backend says the watch is over).
   */
  watchCode(onCode: (code: string) => void, onWatching: (watching: boolean) => void): () => void;
  signOut(): Promise<string | null>;
  consentAi(consent: boolean): Promise<string | null>;
  /** Terno's plans, read when a Pro screen opens (the backend reads at most hourly); a failure keeps what's shown */
  readPlans(): void;
  /** asks Terno's server for the account's Pro again */
  refresh(): Promise<string | null>;
  /** opens the subscription's page in the browser (a purchase made on terno.app) */
  portal(): Promise<string | null>;
}

export function proAccount(rpc: RpcLike, apply: (plan: PlanState) => void): ProAccount {
  const run = async <T>(work: () => Promise<T>, done: (value: T) => void = () => {}): Promise<string | null> => {
    try {
      done(await work());
      return null;
    } catch (error) {
      const state = planOf(error);
      if (state) apply(state);
      return said(error);
    }
  };
  return {
    async sendCode(email) {
      try {
        return await rpc.call("plan.sendCode", email ? { email } : {});
      } catch (error) {
        return { error: said(error) };
      }
    },
    verifyCode: (code, email) => run(() => rpc.call("plan.verifyCode", { code, ...(email ? { email } : {}) }), apply),
    deviceCode: (code) => run(() => rpc.call("plan.deviceCode", { code }), apply),
    watchCode(onCode, onWatching) {
      let live = true;
      // Codex review #6 (plan 304): the backend says when the watch is over (expired, replaced, the code taken)
      let over = false;
      const off = rpc.on("proCode", ({ code }) => {
        if (!live) return;
        if (code === null) {
          over = true;
          off();
          onWatching(false);
          return;
        }
        onCode(code);
      });
      rpc.call("plan.watchCode", {}).then(
        ({ watching }) => {
          // an end heard before this answer stands
          if (live && !over) onWatching(watching);
        },
        () => {
          if (live) onWatching(false);
        },
      );
      return () => {
        if (!live) return;
        live = false;
        off();
        void rpc.call("plan.stopCodeWatch", {}).catch(() => {});
      };
    },
    signOut: () => run(() => rpc.call("plan.signOut", {}), apply),
    consentAi: (consent) => run(() => rpc.call("plan.consentAi", { consent }), apply),
    readPlans: () => void run(() => rpc.call("plan.catalog", {}), apply),
    refresh: () => run(() => rpc.call("plan.refresh", {}), apply),
    portal: () => run(() => rpc.call("plan.portal", {})),
  };
}

/** the email code's digits; another device's are PAIR_CODE_DIGITS, told apart by the count alone */
export const EMAIL_CODE_DIGITS = 6;

/** what a code field holds: digits only, never cut below a device code's length (a pasted one stays whole) */
export const codeDigits = (typed: string): string => typed.replace(/\D/g, "").slice(0, PAIR_CODE_DIGITS);

/**
 * Which check `digits` go to: the email code's, another device's (only when the send asked a code join, plan 320 A), or
 * none yet. By the count alone: a device code is never tried as the email code (the critique of A, 1).
 */
export function codeKind(digits: string, deviceAllowed: boolean): "email" | "device" | null {
  if (digits.length === EMAIL_CODE_DIGITS) return "email";
  if (deviceAllowed && digits.length === PAIR_CODE_DIGITS) return "device";
  return null;
}

/**
 * Plan 298 §3: where the person stands with Pro on this device, for My Account's first rows: Pro (with its renewal),
 * Pro waiting for Terno AI's yes, Pro needing the person to confirm it's still them, a purchase being started, or Free
 * (with a sign-in offered where a server is there and there's an account to send its code to, and the Terno account it's
 * signed in to, if any).
 */
export type ProStanding =
  | { kind: "unavailable" }
  | { kind: "free"; canSignIn: boolean; account: string | null }
  | { kind: "starting" }
  | { kind: "signInAgain"; account: string }
  | { kind: "pro"; plan: Extract<Plan, { tier: "pro" }>; account: string | null; aiConsent: boolean };

export function proStanding(state: PlanState | undefined, hasOwner: boolean): ProStanding {
  const purchase = state?.purchase;
  // no server in this build (or the sample mail): nothing to sign in to
  if (!state || !purchase) return { kind: "unavailable" };
  if (purchase.signInAgain && purchase.account) return { kind: "signInAgain", account: purchase.account };
  if (state.plan.tier === "pro") return { kind: "pro", plan: state.plan, account: purchase.account, aiConsent: purchase.aiConsent };
  if (purchase.claim === "paid") return { kind: "starting" };
  // signed in to a Terno account without Pro: it's still signed in, and can sign out (Astra's plan 380 review, 5)
  return { kind: "free", canSignIn: hasOwner, account: purchase.account };
}

/** Plan 385 §4 (Neon's review, 4): what Pro adds, its own six lines feature by feature as setup names them (the owner, 2026-11-28), for every host's offer */
export const PRO_BENEFITS = ["pro.plan.benefit.1", "pro.plan.benefit.2", "pro.plan.benefit.3", "pro.plan.benefit.4", "pro.plan.benefit.5", "pro.plan.benefit.6"] as const satisfies readonly Key[];

/**
 * Pro's line: its name (plan 308: the plan's own, Pro+, or Pro in the app's words), with when it renews or until when it
 * lasts (a date the token doesn't give reads as plain Pro)
 */
export function proLine(plan: Extract<Plan, { tier: "pro" }>): string {
  const name = plan.name ?? t("pro.plan.pro");
  if (plan.periodEnd === null) return name;
  const date = new Intl.DateTimeFormat(localeTag(), { day: "numeric", month: "long" }).format(plan.periodEnd);
  return t(plan.renews ? "pro.plan.renews" : "pro.plan.until", { name, date });
}

export type DevicesRefusal = { ok: false; error: string; stepUp: boolean; kind: string | null };
export type DevicesOutcome = { ok: true } | DevicesRefusal;

function refusal(error: unknown): DevicesRefusal {
  const details = (error as { details?: { stepUp?: boolean; share?: string; pairing?: string } } | null)?.details;
  return { ok: false, error: said(error), stepUp: details?.stepUp === true, kind: details?.pairing ?? details?.share ?? null };
}

type DeviceSwitch = "shareAiWork" | "syncSettings";

/**
 * Plan 320 §3.5, §4.3–4.4: My Account → Devices. Each answer is applied as the `devices` event applies it; a refusal says
 * why, with `stepUp` when a code to the Terno account comes first.
 */
export function devicesAccount(rpc: RpcLike, apply: (state: DevicesState) => void) {
  const run = async (work: () => Promise<DevicesState>): Promise<DevicesOutcome> => {
    try {
      apply(await work());
      return { ok: true };
    } catch (error) {
      return refusal(error);
    }
  };
  return {
    /** Devices opened: the server's list and a pull while this device has a key */
    read: () => run(() => rpc.call("devices.state", {})),
    /** Start over's confirm: the account's devices as the server lists them now, or why not */
    listNow: () => run(() => rpc.call("devices.list", {})),
    cancelPairing: () => run(() => rpc.call("devices.cancelPairing", {})),
    /** this device joining with the code another shows; resolves once it's added, or why not */
    enterCode: (code: string) => run(() => rpc.call("devices.enterCode", { code })),
    switchToCode: () => run(() => rpc.call("devices.useCode", {})),
    joinAgain: () => run(() => rpc.call("devices.joinAgain", {})),
    showCodeHere: () => run(() => rpc.call("devices.showCodeHere", {})),
    notMe: () => run(() => rpc.call("devices.notMe", {})),
    dismissAdded: (installId: string) => run(() => rpc.call("devices.dismissAdded", { installId })),
    dismissNotice: (notice: "suspected" | "codeShownOn") => run(() => rpc.call("devices.dismissNotice", { notice })),
    remove: (installId: string, lostOrStolen: boolean) => run(() => rpc.call("devices.remove", { installId, lostOrStolen })),
    startOver: () => run(() => rpc.call("devices.startOver", {})),
    setSwitch: (name: DeviceSwitch, on: boolean) => run(() => rpc.call("devices.setSwitch", { switch: name, on })),
    restoreOwnSettings: () => run(() => rpc.call("devices.restoreOwnSettings", {})),
    /** after a failed try (step-up): every other session of the account ends; how many, or why not */
    async signOutOthers(): Promise<{ ok: true; ended: number } | DevicesRefusal> {
      try {
        return { ok: true, ...(await rpc.call("devices.signOutOthers", {})) };
      } catch (error) {
        return refusal(error);
      }
    },
    async sendStepUpCode(): Promise<{ email: string } | { error: string }> {
      try {
        return await rpc.call("devices.sendCode", {});
      } catch (error) {
        return { error: said(error) };
      }
    },
    async verifyStepUpCode(code: string): Promise<string | null> {
      const done = await run(() => rpc.call("devices.verifyCode", { code }));
      return done.ok ? null : done.error;
    },
  };
}

export type DevicesAccount = ReturnType<typeof devicesAccount>;

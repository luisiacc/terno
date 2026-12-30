import type { AttemptError } from "@terno/client/account-status";
import { appleOffered, type AppleOutcome } from "@terno/client/apple-purchase";
import type { Account, PlanState } from "@terno/core";
import type { Key } from "@terno/i18n";
import { APPLE_OUTCOME_LINE, type AppleResult } from "./apple-purchase";
import type { Connected, ConnectMethod } from "./sign-in";

/**
 * Plan 386: the phone's onboarding, in the protected Welcome slot. Two intro pages (Terno, What matters), the Terno Pro step
 * where the App Store offers it (§3), notifications while they're unanswered (plan 540), then Add your mail. The intro shows once (`introSeen`, this phone's record), and Add
 * your mail opens directly whenever the person has been past Welcome before.
 */

export interface OnboardingRecord {
  /** Skip was pressed, or page 2 finished */
  introSeen: boolean;
  /**
   * This install has shown mail (yours, or the sample mail): a Welcome after it, the sample mail left or the last account
   * removed, opens on Add your mail on any later launch too (Astra's code review, 3: an install that had mail before the
   * record existed)
   */
  mailShown: boolean;
  /**
   * The Terno Pro step handed a purchase on to Add your mail (bought, Terno's word to come, or waiting for approval): page
   * 2's Continue goes straight to Add your mail after it, since the plan may still read Free until the purchase is
   * confirmed and Get Pro would only bring the same purchase back (Astra's code review of step 3, 2)
   */
  proHandedOff: boolean;
}

export const NO_RECORD: OnboardingRecord = { introSeen: false, mailShown: false, proHandedOff: false };

/** the record as the file has it; anything unreadable is a phone that hasn't seen the intro nor shown mail */
export function onboardingRecordOf(text: string | null): OnboardingRecord {
  if (!text) return NO_RECORD;
  try {
    const v = JSON.parse(text) as Partial<OnboardingRecord> | null;
    return { introSeen: v?.introSeen === true, mailShown: v?.mailShown === true, proHandedOff: v?.proHandedOff === true };
  } catch {
    return NO_RECORD;
  }
}

/**
 * Where Welcome opens: the intro the first time; Add your mail (as the stack's root, nothing behind it) once the intro was
 * seen, or with a known reason the person has been here before: this install showed their mail or the sample mail (they
 * left the sample mail, or removed their last account), or it keeps a sample mailbox from before the record existed.
 */
export function onboardingStart(o: { introSeen: boolean; mailShown: boolean; sampleKept: boolean }): "intro" | "addMail" {
  return o.introSeen || o.mailShown || o.sampleKept ? "addMail" : "intro";
}

/**
 * Page 2's Continue: the Terno Pro step when the App Store offers it (plan 386 §3), otherwise Add your mail; Add your mail
 * too once the step handed a purchase off (`proHandedOff`), whatever the plan reads meanwhile
 */
export function afterIntro(o: { offerPro: boolean; proHandedOff?: boolean }): "pro" | "addMail" {
  return o.offerPro && !o.proHandedOff ? "pro" : "addMail";
}

/** Plan 386 §3: the Terno Pro step is built (the seam it was until then; a build can still turn it off here) */
export const PRO_STEP_BUILT = true;

/**
 * Whether page 2's Continue offers Pro (§3): as My Account sells it (`appleOffered`: iOS with StoreKit, a catalog that
 * sells, Free with no paid purchase waiting), and Welcome is never the sample mail. Read once, as Continue is pressed:
 * eligibility decides only whether the step is entered (Astra's review, 3).
 */
export function offersPro(plan: PlanState | undefined, o: { storeKit: boolean; built?: boolean }): boolean {
  return (o.built ?? PRO_STEP_BUILT) && appleOffered(plan, { demo: false, storeKit: o.storeKit });
}

/**
 * Settings → Show Setup Again (plan 400, as the desktop's Help → Show Setup Again, plan 297): the onboarding's steps over
 * the app as a preview, nothing saved. Welcome's steps live under /welcome and note this phone's record; the preview's
 * live under /setup and note nothing, and offer Terno Pro wherever this build sells it, whatever the plan reads now
 * (there's nothing to hand off: a purchase made in it is a real one, and the record stays as it was).
 */
export type OnboardingStep = "pro" | "notify" | "add-mail" | "other-mail";

export interface OnboardingWay {
  preview: boolean;
  /** the step's route in this flow */
  route(step: OnboardingStep): string;
  /** whether page 2's Continue goes on to Terno Pro */
  offerPro(plan: PlanState | undefined, o: { storeKit: boolean; proHandedOff: boolean; built?: boolean; aiHidden?: boolean }): boolean;
}

export const WELCOME_WAY: OnboardingWay = {
  preview: false,
  route: (step) => `/welcome/${step}`,
  // plan 505: a phone whose last account was removed keeps AI hidden, and its offers with it
  offerPro: (plan, o) => afterIntro({ offerPro: !o.aiHidden && offersPro(plan, o), proHandedOff: o.proHandedOff }) === "pro",
};

export const PREVIEW_WAY: OnboardingWay = {
  preview: true,
  route: (step) => `/setup/${step}`,
  offerPro: (_plan, o) => (o.built ?? PRO_STEP_BUILT) && o.storeKit,
};

/**
 * What the Terno Pro step does with what Get Pro or Restore Purchases came to (§3, Astra's review 1 and 3):
 * - a purchase made (`pro`; `later`, its word to come; `pending`, waiting for approval): its line as a snack, and Add your
 *   mail in place of this step, so Back can't open Get Pro again. With no account yet, a purchase is received, never "on":
 *   Pro starts when the first account connects (the paid claim, plan 344). A subscription Restore found but Terno couldn't
 *   confirm yet says so in its own words, never as a new purchase; the success haptic is only for one confirmed (`pro`),
 *   bought or restored (Astra's code review of step 3, 3).
 * - a closed sheet: nothing, the person stays
 * - anything else (another account's, ended, nothing to restore, refused, a failure): its line under the buttons
 */
export type ProStepNext = { kind: "onward"; line: { [A in keyof typeof ONWARD]: (typeof ONWARD)[A][keyof (typeof ONWARD)[A]] }[keyof typeof ONWARD]; confirmed: boolean } | { kind: "stay"; line: { key: (typeof APPLE_OUTCOME_LINE)[keyof typeof APPLE_OUTCOME_LINE] | "mobile.onboarding.pro.none" } | { said: string } | null };

const ONWARD = {
  buy: { pro: "mobile.onboarding.pro.received", later: "mobile.onboarding.pro.later", pending: "mobile.onboarding.pro.pending" },
  restore: { pro: "mobile.onboarding.pro.received", later: "mobile.onboarding.pro.restoreLater", pending: "mobile.onboarding.pro.pending" },
} as const satisfies Record<"buy" | "restore", Partial<Record<AppleOutcome, Key>>>;

export function proStepNext(r: AppleResult, action: "buy" | "restore", hadPro = false): ProStepNext {
  const { outcome } = r;
  if (outcome === "pro" || outcome === "later" || outcome === "pending") return { kind: "onward", line: ONWARD[action][outcome], confirmed: outcome === "pro" };
  // plan 584: a subscription bought on terno.app isn't the App Store's to restore, and here is where the person learns it (one who has it here
  // already hears only what the App Store said)
  if (outcome === "none" && !hadPro) return { kind: "stay", line: { key: "mobile.onboarding.pro.none" } };
  if (outcome) return { kind: "stay", line: { key: APPLE_OUTCOME_LINE[outcome] } };
  return { kind: "stay", line: r.error ? { said: r.error } : null };
}

// ── Add your mail's choices ─────────────────────────────────────────────────────────────────────────────────────────────

/** What this build can connect (plan 386, Astra's review 8): its clients, on its system */
export interface ConnectBuild {
  os: "ios" | "android" | string;
  oauth: { google?: string | null; microsoft?: string | null; androidSignatureHash?: string | null } | undefined;
  /** the host can read mail by IMAP (`capabilities.imap`, plan 387) */
  imap: boolean;
}

export interface ConnectChoice {
  /** the providers whose buttons show, in order */
  providers: ConnectMethod[];
  /** iCloud and other mail (Android: Other mail) */
  other: boolean;
}

/**
 * The providers a build can sign in with: Google on iOS with its iOS client (Android's comes with Play services' sign-in,
 * plan 384 §5); Microsoft with its Entra app, on Android only once the signature hash is registered. A provider that
 * can't connect is left out rather than shown to fail; sample mail is always there.
 */
export function connectChoice(b: ConnectBuild): ConnectChoice {
  const providers: ConnectMethod[] = [];
  const android = b.os === "android";
  if (!android && b.oauth?.google) providers.push("google");
  if (b.oauth?.microsoft && (!android || b.oauth.androidSignatureHash)) providers.push("microsoft");
  return { providers, other: b.imap };
}

/** iCloud and other mail's name (Android: Other mail), on the choice and on the form it opens alike (Astra's review 6) */
export const otherMailTitle = (os: ConnectBuild["os"]): "mobile.connect.otherAndroid" | "mobile.connect.other" => (os === "android" ? "mobile.connect.otherAndroid" : "mobile.connect.other");

// ── the choices' one busy state ─────────────────────────────────────────────────────────────────────────────────────────

export type ConnectBusy = ConnectMethod | "sample" | "imap";

export interface ConnectState {
  /** what's running: a sign-in, opening the sample mail, or the IMAP form's (plan 387); every choice waits while any runs */
  busy: ConnectBusy | null;
  error: AttemptError | null;
}

export const CONNECT_IDLE: ConnectState = { busy: null, error: null };

/** what the page showing the choices does with an outcome */
export interface ConnectHandlers {
  /** opens the sample mail; false when it was refused (and said) */
  openSample(): Promise<boolean>;
  /**
   * A connected account: Welcome lands on Mail, Settings goes back. The choices stay busy until it settles: Welcome's
   * settles once Mail is open, so nothing (the sample mail) is chosen while the account is on its way (Astra's code review, 2)
   */
  connected(account: Account): void | Promise<void>;
}

export interface ConnectFlow {
  readonly state: ConnectState;
  subscribe(listener: () => void): () => void;
  /** the page showing the choices; an outcome goes to the latest one's, even once it has gone */
  handle(handlers: ConnectHandlers): void;
  connect(method: ConnectMethod): Promise<void>;
  openSample(): Promise<void>;
  /**
   * The IMAP form's way in (plan 387, Astra's review 1): `work` runs under the same busy state, held until it settles
   * (Mail landed, the form gone), so Back to the choices shows it running and starts nothing else. Its outcome is the
   * caller's. False: something else was running, nothing ran.
   */
  hold(busy: ConnectBusy, work: () => Promise<void>): Promise<boolean>;
}

const NO_HANDLERS: ConnectHandlers = { openSample: async () => false, connected() {} };

/**
 * Add your mail's and Settings' Add account's actions (plan 386, Astra's review 9): one busy state over the sign-ins and the
 * sample mail, so the sample mail is never opened while a sign-in finishes, nor a second sign-in started. A connected
 * account is handed on whatever happened to the page since it began (review 5: Welcome may already have gone, as the
 * accounts' event can come before the sign-in's answer).
 */
export function connectFlow(connect: (method: ConnectMethod) => Promise<Connected>): ConnectFlow {
  let state = CONNECT_IDLE;
  let handlers = NO_HANDLERS;
  const listeners = new Set<() => void>();
  const set = (next: ConnectState) => {
    state = next;
    for (const l of listeners) l();
  };
  return {
    get state() {
      return state;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    handle(next) {
      handlers = next;
    },
    async connect(method) {
      if (state.busy) return;
      set({ busy: method, error: null });
      const result = await connect(method);
      if (result.kind !== "connected") return set({ busy: null, error: result.kind === "failed" ? result.error : null });
      try {
        await handlers.connected(result.account);
      } finally {
        set(CONNECT_IDLE);
      }
    },
    async openSample() {
      if (state.busy) return;
      set({ busy: "sample", error: null });
      // switched: this mailbox's screens are gone; refused: the person stays here, free to choose again
      if (!(await handlers.openSample())) set(CONNECT_IDLE);
    },
    async hold(busy, work) {
      if (state.busy) return false;
      set({ busy, error: null });
      try {
        await work();
      } finally {
        set(CONNECT_IDLE);
      }
      return true;
    },
  };
}

const flows = new WeakMap<object, ConnectFlow>();

/**
 * The mailbox client's one flow (Astra's code review, 1): what runs is the mailbox's, not the page's, so Back and Add your
 * mail again while a sign-in is still setting up shows it running, and starts nothing else. Another client (the other
 * mailbox, a new open) starts idle.
 */
export function connectFlowOf<C extends object>(client: C, connect: (client: C, method: ConnectMethod) => Promise<Connected>): ConnectFlow {
  let flow = flows.get(client);
  if (!flow) flows.set(client, (flow = connectFlow((method) => connect(client, method))));
  return flow;
}

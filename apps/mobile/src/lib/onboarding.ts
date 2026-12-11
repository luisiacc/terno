import type { AttemptError } from "@terno/client/account-status";
import type { Account } from "@terno/core";
import type { Connected, ConnectMethod } from "./sign-in";

/**
 * Plan 386: the phone's onboarding, in the protected Welcome slot. Two intro pages (Terno, What matters), then Add your mail;
 * the Terno Pro step (§3) is a seam until it's built: `afterIntro` takes `offerPro`, false for now. The intro shows once
 * (`introSeen`, this phone's record), and Add your mail opens directly whenever the person has been past Welcome before.
 */

export interface OnboardingRecord {
  /** Skip was pressed, or page 2 finished */
  introSeen: boolean;
}

export const NO_RECORD: OnboardingRecord = { introSeen: false };

/** the record as the file has it; anything unreadable is a phone that hasn't seen the intro */
export function onboardingRecordOf(text: string | null): OnboardingRecord {
  if (!text) return NO_RECORD;
  try {
    const v = JSON.parse(text) as Partial<OnboardingRecord> | null;
    return { introSeen: v?.introSeen === true };
  } catch {
    return NO_RECORD;
  }
}

/**
 * Where Welcome opens: the intro the first time; Add your mail (as the stack's root, nothing behind it) once the intro was
 * seen, or with no record but a known reason the person has been here before: this launch showed their mail or the sample
 * mail (they left the sample mail, or removed their last account), or the install keeps a sample mailbox from before the
 * record existed.
 */
export function onboardingStart(o: { introSeen: boolean; mailShownThisLaunch: boolean; sampleKept: boolean }): "intro" | "addMail" {
  return o.introSeen || o.mailShownThisLaunch || o.sampleKept ? "addMail" : "intro";
}

/**
 * This launch: whether mail was shown (yours, or the sample mail). A Welcome after that, the sample mail left or the last
 * account removed, opens on Add your mail. Noted by the root while the tabs show; the app's life is the launch.
 */
let mailShown = false;
export const thisLaunch = {
  noteMailShown(): void {
    mailShown = true;
  },
  mailShown: (): boolean => mailShown,
};

/**
 * Page 2's Continue: the Terno Pro step when the App Store offers it (plan 386 §3), otherwise Add your mail. `offerPro` is
 * false until the Pro step is built (`PRO_STEP_BUILT`).
 */
export function afterIntro(o: { offerPro: boolean }): "pro" | "addMail" {
  return o.offerPro ? "pro" : "addMail";
}

/** Plan 386 §3's seam: no Pro step yet, so nothing offers Pro before the account; its route and `appleOffered` come with it */
export const PRO_STEP_BUILT = false;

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

// ── the choices' one busy state ─────────────────────────────────────────────────────────────────────────────────────────

export interface ConnectState {
  /** what's running: a sign-in, or opening the sample mail; every choice waits while any runs */
  busy: ConnectMethod | "sample" | null;
  error: AttemptError | null;
}

export const CONNECT_IDLE: ConnectState = { busy: null, error: null };

export interface ConnectFlowDeps {
  connect(method: ConnectMethod): Promise<Connected>;
  /** opens the sample mail; false when it was refused (and said) */
  openSample(): Promise<boolean>;
  /** a connected account: Welcome lands on Mail, Settings goes back; runs even when the page has gone meanwhile */
  connected(account: Account): void;
  /** the page's state; a no-op once it's gone */
  show(state: ConnectState): void;
}

/**
 * Add your mail's and Settings' Add account's actions (plan 386, Astra's review 9): one busy state over the sign-ins and the
 * sample mail, so the sample mail is never opened while a sign-in finishes, nor a second sign-in started. A connected
 * account is handed on whatever happened to the page since it began (review 5: Welcome may already have gone, as the
 * accounts' event can come before the sign-in's answer).
 */
export function connectFlow(deps: ConnectFlowDeps) {
  let state = CONNECT_IDLE;
  const set = (next: ConnectState) => {
    state = next;
    deps.show(next);
  };
  return {
    get state() {
      return state;
    },
    async connect(method: ConnectMethod): Promise<void> {
      if (state.busy) return;
      set({ busy: method, error: null });
      const result = await deps.connect(method);
      set({ busy: null, error: result.kind === "failed" ? result.error : null });
      if (result.kind === "connected") deps.connected(result.account);
    },
    async openSample(): Promise<void> {
      if (state.busy) return;
      set({ busy: "sample", error: null });
      // switched: this mailbox's screens are gone; refused: the person stays here, free to choose again
      if (!(await deps.openSample())) set(CONNECT_IDLE);
    },
  };
}

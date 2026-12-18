/**
 * Plan 320 §3.5, §4.3–4.4, §12: Settings → My Account → Devices, as the backend tells the windows (the `devices` event and
 * every `devices.*` method's answer). The window words it (en and es); nothing here is copy.
 */

/**
 * A device code's digits: 8, so a new device tells it from the 6-digit email code by its length alone and never sends it
 * to the email verifier (plan 320, the one-code design's critique, 1)
 */
export const PAIR_CODE_DIGITS = 8;
export const PAIR_CODE_RE = /^\d{8}$/;

/**
 * Where this Mac stands with the Terno account's devices:
 * - `unavailable`: this build has no Terno server (nothing to show);
 * - `signedOut`: no Terno account signed in here (Pro's own card asks for a code);
 * - `notPro`: signed in, without Pro (adding a device comes with Pro);
 * - `off`: Pro and signed in, and no second device yet (Decision 7: nothing is created or sent);
 * - `paired`: this device and at least one other share the account's key;
 * - `lapsed`: paired, and Pro ended: syncing stopped, each device keeps what it has;
 * - `gone`: the account's sharing was deleted on Terno's server (Pro ended long ago): stopped, local data kept;
 * - `setUpElsewhere`: another device started sharing over (a new key): "Sharing was set up again on another device", with Add this device;
 * - `removed`: another device removed this one: Add this device to pair again.
 */
export type DevicesStatus = "unavailable" | "signedOut" | "notPro" | "off" | "paired" | "lapsed" | "gone" | "setUpElsewhere" | "removed";

export interface DeviceView {
  /** the install's id on Terno's server (absent for a non-member's list, which shows only dates) */
  installId: string | null;
  /** its name, from its own sealed `device` record; null until that record arrives (or for a non-member) */
  name: string | null;
  addedAt: number;
  /** when the server last heard from it (at most hourly); null: never since it was added */
  seenAt: number | null;
  /** this Mac */
  self: boolean;
}

/**
 * The code fallback, on either side (§4.3, prompted by itself, §4.7 item 5):
 * - the opener (a member, for a joining device): `showing` the code until `until`, `entering` once the other device joined, `adding` while the
 *   confirmations, the first upload and the commit go, `waiting` for the new device's own record, `added`; or `failed`;
 * - the joiner (`enterCode`): `joining` through the steps, then `added`; or `failed`.
 */
export type PairingPhase = "showing" | "entering" | "adding" | "waiting" | "added" | "joining" | "failed";
/**
 * Why a pairing failed: `mismatch`, the code didn't match ("That code didn't match. Try again on your other device.");
 * `tryFailed`, the opener's after a failed try (§4.3 step 7: maybe someone else is signed in, with Sign out all other
 * devices); `expired`, the code's 5 minutes ran out or the pairing ended; `notAdded`, the new device lost its key before
 * keeping it ("This device wasn't added. Try again from your other device."); `unreachable`; `busy` (too many tries);
 * `tooLarge`, the opener's settings are past what one upload carries (never sent in part).
 */
export type PairingFailure = "mismatch" | "tryFailed" | "expired" | "notAdded" | "unreachable" | "busy" | "tooLarge";

export interface PairingView {
  role: "opener" | "joiner";
  phase: PairingPhase;
  /** the opener's 8 digits, while they can be typed */
  code: string | null;
  /** when the code stops working */
  until: number | null;
  /** the device added (its name once its record arrived) */
  added: string | null;
  failure: PairingFailure | null;
  /** the opener's, for a device joining by signing in: when it asked to join, so the prompt tells joins apart */
  asked?: number;
  /** the opener's: the code signs a device without the Pro mailbox in to the Terno account too (the one-code design, A) */
  signIn?: true;
  /** the code another device opened, shown here too (the owner, 2026-12-08: the code on every device) */
  shared?: true;
}

/**
 * §4.7 item 7, this Mac joining by signing in: `adding` (the key is here, the server adding it), `waiting` for one of
 * the other devices (`offerCode`: "Use a code instead" after 2 minutes), `code` (type the code shown on another device;
 * `codeShowing`: one shows it now), `stepUp` (a code to the account first), `failed` (`expired`: a day without an
 * answer; `ended`: the other side stopped it twice; Try again). `failure: "mailbox"` (couldn't be confirmed through the
 * mailbox) stays beside the code field it moved to (the code review, G11).
 */
export interface JoiningView {
  phase: "adding" | "waiting" | "code" | "stepUp" | "failed";
  offerCode: boolean;
  codeShowing: boolean;
  failure: "mailbox" | "expired" | "ended" | null;
}

/** §4.7 item 7 (the design review, A5): a device the server added since this Mac last looked, until dismissed */
export interface AddedNotice {
  installId: string;
  /** its name once its record arrived; null: "A device was added" */
  name: string | null;
  at: number;
}

export interface DevicesState {
  status: DevicesStatus;
  /** the Terno account's address (where a step-up code goes) */
  account: string | null;
  /** this Mac's install and name ("" when the host gives none, the web: the window words it) */
  self: { installId: string | null; name: string };
  /** the account's devices, this one included, oldest first (empty until Devices has asked the server) */
  devices: DeviceView[];
  /** The last sync confirmed Pro and a second device in this epoch. */
  pushEligible?: boolean;
  /** per device, not synced: on once a second device is added, off without signing out */
  switches: { shareAiWork: boolean; syncSettings: boolean };
  pairing: PairingView | null;
  /** a sign-in code verified for this session counts until then (Remove, Start over, the first Add) */
  stepUpUntil: number | null;
  /** "Use this Mac's settings instead" is offered until then, after this device first took the account's settings */
  restoreUntil: number | null;
  /** plan 348 §5: while that's offered, how many of this Mac's own a first join couldn't add past a limit, per record kind */
  notAdded: { kind: string; count: number }[];
  /** the local guard (§3.3): past the day's lookups, this device works on its own until then (its next midnight) */
  aloneUntil: number | null;
  /** §4.7: this Mac joining the account's devices by itself; null: not joining */
  joining: JoiningView | null;
  /** §4.7 item 7: devices added since this Mac last looked, each with "Not you?" */
  added: AddedNotice[];
  /** §4.7 item 5: another device shows the code for a joining device, with "Show code here" */
  codeShownOn: { installId: string; name: string | null } | null;
  /** §4.7 item 7: a device asked to join and couldn't be confirmed (the warning, with Sign out all other devices) */
  suspected: boolean;
}

export const DEVICES_UNAVAILABLE: DevicesState = {
  status: "unavailable",
  account: null,
  self: { installId: null, name: "" },
  devices: [],
  switches: { shareAiWork: false, syncSettings: false },
  pairing: null,
  stepUpUntil: null,
  restoreUntil: null,
  notAdded: [],
  aloneUntil: null,
  joining: null,
  added: [],
  codeShownOn: null,
  suspected: false,
};

import { isValidEmail } from "@terno/core";
import { codeDigits, codeKind } from "./pro";

/**
 * Plan 298, 304 and 320, framework-free for every host (plan 380 §3, Neon's review 6): confirming it's you with a code
 * mailed to the Terno account's address. The desktop's ProConfirm in a controller: an address (the account's, or another
 * the person types), Send code, then one field for the 6 digits mailed or the 8 another device shows (only when the send
 * asked a join, told apart by the count alone); while it's open, the code is looked for in that mailbox and, found,
 * confirmed once. Every refusal is said in the backend's plain words.
 */

/** Who sends the code and checks it: Pro's sign-in, or Devices' step-up */
export interface CodeVia {
  /** `device`: the send asked a code join too, so the field takes the 8 digits another device shows */
  send(email: string): Promise<{ email: string; device?: true } | { error: string }>;
  /** why not, else null */
  verify(code: string, email: string | undefined): Promise<string | null>;
  device?(code: string): Promise<string | null>;
  /** the mailbox watch for the code just sent (plan 304): gives back how to stop it */
  watch?(onCode: (code: string) => void, onWatching: (watching: boolean) => void): () => void;
}

export interface CodeEntryState {
  /** the address typed instead of the account's (null: the account's own) */
  address: string | null;
  /** where the code went, once sent */
  sentTo: string | null;
  /** the send asked a code join: the 8 digits another device shows are taken too */
  sentOther: boolean;
  code: string;
  busy: "send" | "verify" | null;
  error: string | null;
  /** the mailbox is watched for the code */
  watching: boolean;
  /** confirmed: the host closes the sheet */
  done: boolean;
}

export interface CodeEntry {
  state(): CodeEntryState;
  /** sends a code (again: Send a new code) to the typed address, else the account's */
  send(): Promise<void>;
  /** the field typed: digits only; a whole code goes at once (6, or 8 when another device's is taken) */
  type(text: string): void;
  /** Confirm */
  submit(): Promise<void>;
  /** Use another address (null: back to the account's own) */
  other(address: string | null): void;
  /** the sheet went: the watch ends and nothing more is published */
  dispose(): void;
}

export function createCodeEntry(via: CodeVia, email: string, publish: (state: CodeEntryState) => void): CodeEntry {
  let state: CodeEntryState = { address: null, sentTo: null, sentOther: false, code: "", busy: null, error: null, watching: false, done: false };
  let live = true;
  /** one gate for every submission and send (state is published, never read back late) */
  let working = false;
  /** the digits tried for the code sent last, and one from the mailbox waiting for a confirmation under way */
  let tried = new Set<string>();
  let waiting: string | null = null;
  let stopWatch: (() => void) | null = null;
  const set = (next: Partial<CodeEntryState>) => {
    state = { ...state, ...next };
    if (live) publish(state);
  };

  const submit = async (digits: string): Promise<void> => {
    const kind = codeKind(digits, state.sentOther && !!via.device);
    if (!live || working || !kind || state.done) return;
    working = true;
    tried.add(digits);
    set({ busy: "verify", error: null });
    const why = kind === "device" ? await via.device!(digits) : await via.verify(digits, state.sentTo ?? undefined);
    working = false;
    if (!live) return;
    if (!why) {
      stopWatch?.();
      stopWatch = null;
      set({ busy: null, done: true, watching: false });
      return;
    }
    set({ busy: null, error: why });
    // the mailbox's code came while this one was being tried: it's tried now
    const next = waiting;
    waiting = null;
    if (next && !tried.has(next)) {
      set({ code: next });
      await submit(next);
    }
  };

  const watch = () => {
    stopWatch?.();
    stopWatch = null;
    if (!via.watch) return;
    set({ watching: false });
    stopWatch = via.watch(
      (digits) => {
        if (!live || tried.has(digits)) return;
        if (working) {
          waiting = digits;
          return;
        }
        set({ code: digits });
        void submit(digits);
      },
      (watching) => set({ watching }),
    );
  };

  return {
    state: () => state,
    async send() {
      if (!live || working) return;
      const to = state.address === null ? email : state.address.trim();
      if (state.address !== null && !isValidEmail(to)) return;
      working = true;
      set({ busy: "send", error: null });
      const sent = await via.send(to);
      working = false;
      if (!live) return;
      if ("error" in sent) {
        set({ busy: null, error: sent.error });
        // a code the mailbox brought meanwhile is for the challenge still standing (Astra's plan 380 review, 7)
        const next = waiting;
        waiting = null;
        if (next && state.sentTo && !tried.has(next)) {
          set({ code: next });
          await submit(next);
        }
        return;
      }
      tried = new Set();
      waiting = null;
      // as the send says, never the field's own guess
      set({ busy: null, sentTo: sent.email, sentOther: sent.device === true && !!via.device, code: "" });
      watch();
    },
    type(text) {
      const code = codeDigits(text);
      set({ code });
      // a 6-digit code that may be the start of another device's 8 waits for Confirm
      const whole = state.sentOther ? code.length === 8 : code.length === 6;
      if (whole) void submit(code);
    },
    submit: () => submit(state.code),
    other(address) {
      if (working) return;
      set({ address, error: null });
    },
    dispose() {
      live = false;
      stopWatch?.();
      stopWatch = null;
    },
  };
}

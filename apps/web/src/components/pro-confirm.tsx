import { isValidEmail, PAIR_CODE_DIGITS } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Input } from "@terno/ui/components/input";
import { Spinner } from "@terno/ui/components/spinner";
import { useEffect, useId, useRef, useState } from "react";
import { aiHidden } from "~/lib/ai";
import { checkPurchase, deviceCode, sendCode, verifyCode, watchCode } from "~/lib/pro-account";
import { checkout } from "~/lib/pro-offer";
import { setApp, useApp } from "~/state/app";

/**
 * Why the owner confirms who they are: a restore on a new install, or Pro asking again (plan 344: never a purchase);
 * plan 320: or Devices' step-up (adding, removing, starting over), the session kept.
 */
export type ConfirmReason = "restore" | "again" | "stepUp";

const TITLE = { restore: "pro.confirm.restore.title", again: "pro.confirm.again.title", stepUp: "devices.stepUp.title" } as const;
const BODY = { restore: "pro.confirm.restore.body", again: "pro.confirm.again.body", stepUp: "devices.stepUp.body" } as const;

/** Who sends the code and checks it: Pro's sign-in by default; Devices' step-up its own (plan 320) */
export interface CodeVia {
  /** `device`: the send asked a code join too, so the field takes the 8 digits another device shows (plan 320, A) */
  send(email: string): Promise<{ email: string; device?: true } | { error: string }>;
  /** why not, else null */
  verify(code: string, email: string | undefined): Promise<string | null>;
  /** plan 320, the one-code design (A): the 8 digits another device of that account shows, after a code to another address */
  device?(code: string): Promise<string | null>;
}

const PRO_VIA: CodeVia = { send: (email) => sendCode(email), verify: (code, email) => verifyCode(code, email), device: (code) => deviceCode(code) };

/** the email code's digits; the device code's are PAIR_CODE_DIGITS, told apart by the count alone (never tried as the other) */
const EMAIL_CODE_DIGITS = 6;

/**
 * Plan 298: the person confirms it's them with a 6-digit code mailed to their Terno account's address; the backend then
 * moves the paid purchase to that account and Pro starts (or a restore brings it back). One field, pasted or typed;
 * every refusal said under it in the backend's plain words. Plan 304: while it's open, the code is looked for in that
 * mailbox when it's on this Mac (Spam too) and, found, filled in and confirmed once; typing still works meanwhile.
 * Plan 320 §3.4: with `other` (a restore), the person may give another address first: a Terno account whose mailbox
 * isn't this Mac's owner's, its code read wherever that mail is. The one-code design (A): then the 8 digits another device
 * of that account shows sign this Mac in too, and sync it; the field tells the two codes apart by their count.
 */
export function ProConfirm({ reason, email, other = false, via = PRO_VIA, onCancel, body: why }: { reason: ConfirmReason; email: string; other?: boolean; via?: CodeVia; /** plan 320: a step-up the person can leave (Cancel at the end of its buttons) */ onCancel?: () => void; /** plan 320 §4.7: what the code is for, in place of the reason's own line (this Mac joining) */ body?: string }) {
  /** plan 320: the address typed instead of `email` (null: `email`) */
  const [address, setAddress] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  /** where the code went, read synchronously by a confirmation (the mailbox's code comes outside a render) */
  const sentRef = useRef<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** plan 320 (A): the code went to another address, so another device of that account may show a code to type here too */
  const [sentOther, setSentOther] = useState(false);
  /** each code sent starts one watch for it (Resend, a new one) */
  const [sends, setSends] = useState(0);
  const [watching, setWatching] = useState(false);
  // plan 304 (Codex critique #7): one gate for every submission, read synchronously (state is a render behind)
  const working = useRef(false);
  /** the digits tried for the code sent last, and one from the mailbox waiting for a confirmation under way */
  const tried = useRef(new Set<string>());
  const waiting = useRef<string | null>(null);
  const hint = useId();
  const lead = useId();
  const errorId = useId();

  const send = async () => {
    if (working.current) return;
    working.current = true;
    setBusy("send");
    setError(null);
    // the address the hint names, always said (plan 320: Pro asking again names the account's, not the owner's)
    const sent = await via.send(address === null ? email : address.trim());
    working.current = false;
    setBusy(null);
    if ("error" in sent) return setError(sent.error);
    sentRef.current = sent.email;
    setSentTo(sent.email);
    // as the send says, never the field's own guess (the Codex review, 1: a "sign in again" can ask one too)
    setSentOther(sent.device === true && !!via.device);
    setCode("");
    tried.current = new Set();
    waiting.current = null;
    setSends((n) => n + 1);
  };
  /** the digits passed in, never read from state: pressing Confirm and the mailbox's code take the same path */
  const submit = async (digits: string) => {
    const device = digits.length === PAIR_CODE_DIGITS && sentOther && !!via.device;
    if (working.current || (digits.length !== EMAIL_CODE_DIGITS && !device)) return;
    working.current = true;
    tried.current.add(digits);
    setBusy("verify");
    setError(null);
    // by the count alone: a device code never goes to the email code's check (the critique of A, 1)
    const why = device ? await via.device!(digits) : await via.verify(digits, sentRef.current ?? undefined);
    working.current = false;
    setBusy(null);
    // on success the plan's change takes this card away
    if (!why) return;
    setError(why);
    // Codex review #5: the mailbox's code came while this one was being tried: it's tried now
    const next = waiting.current;
    waiting.current = null;
    if (next && !tried.current.has(next)) {
      setCode(next);
      void submit(next);
    }
  };

  // plan 304: one watch per code sent, ended when the field goes (or the next send replaces it)
  useEffect(() => {
    if (!sends) return;
    setWatching(false);
    return watchCode((digits) => {
      // each code once; over a confirmation under way it waits for that one's answer; typing stays possible
      if (tried.current.has(digits)) return;
      if (working.current) {
        waiting.current = digits;
        return;
      }
      setCode(digits);
      void submit(digits);
    }, setWatching);
  }, [sends]);
  const hidden = useApp(aiHidden);
  const body = hidden && reason === "restore" ? "pro.confirm.restore.bodyNoAi" : BODY[reason];
  const typed = address !== null && isValidEmail(address.trim());

  return (
    <div className="py-3" data-testid="pro-confirm" data-reason={reason}>
      <p className="text-sm font-medium">{t(TITLE[reason])}</p>
      {(why ?? body) && <p className="mt-0.5 text-xs text-muted-foreground">{why ?? t(body)}</p>}
      {/* plan 320 (A): where the code is, said first and plainly: on the other device, not in this window or the email */}
      {sentTo && sentOther && (
        <p id={lead} className="mt-2.5 text-sm font-medium text-foreground" data-testid="pro-confirm-other-device">
          {t("pro.confirm.otherDevice")}
        </p>
      )}
      <p id={hint} className="mt-0.5 text-xs text-muted-foreground" data-testid="pro-confirm-hint">
        {sentTo ? (sentOther ? t("pro.confirm.otherDevice.how", { email: sentTo }) : t("pro.confirm.sent", { email: sentTo })) : address !== null ? t("pro.confirm.other.hint") : t("pro.confirm.to", { email })}
        {sentTo && watching ? ` ${t("pro.confirm.watching")}` : ""}
      </p>
      {sentTo ? (
        <form
          className="mt-2.5 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(code);
          }}
        >
          <Input
            // the code is the next thing to do: typed or pasted straight in
            autoFocus
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label={t(sentOther ? "pro.confirm.anyCode" : "pro.confirm.code")}
            aria-describedby={[...(sentOther ? [lead] : []), hint, ...(error ? [errorId] : [])].join(" ")}
            aria-invalid={error ? true : undefined}
            // the field's own wash (plan 118), seen on a card in dark too (plan 320's staging run)
            className="h-7 w-28 tabular-nums"
            value={code}
            // never cut short: a device code pasted where only the email code goes stays whole and isn't sent anywhere
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, PAIR_CODE_DIGITS))}
            data-testid="pro-confirm-code"
          />
          <Button type="submit" size="sm" disabled={code.length !== EMAIL_CODE_DIGITS && !(sentOther && code.length === PAIR_CODE_DIGITS)} loading={busy === "verify"} data-testid="pro-confirm-submit">
            {t("pro.confirm.submit")}
          </Button>
          <Button type="button" variant="link" size="sm" className="text-xs" disabled={busy !== null} onClick={() => void send()} data-testid="pro-confirm-resend">
            {t("pro.confirm.resend")}
          </Button>
          {onCancel && <CancelLink onCancel={onCancel} />}
        </form>
      ) : address !== null ? (
        // plan 320: the Terno account's address, then its code
        <form
          className="mt-2.5 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed) void send();
          }}
        >
          <Input
            autoFocus
            type="email"
            autoComplete="email"
            spellCheck={false}
            aria-label={t("pro.confirm.address")}
            aria-describedby={error ? `${hint} ${errorId}` : hint}
            aria-invalid={error ? true : undefined}
            placeholder={t("pro.confirm.address")}
            className="h-7 w-56"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            data-testid="pro-confirm-address"
          />
          <Button type="submit" size="sm" disabled={!typed} loading={busy === "send"} data-testid="pro-confirm-send">
            {t("pro.confirm.send")}
          </Button>
          {/* BoardUI's secondary link, in the ink: the card's surface isn't one the accent is checked on */}
          <Button
            type="button"
            variant="link-secondary"
            size="sm"
            className="text-xs"
            disabled={busy !== null}
            onClick={() => {
              setError(null);
              setAddress(null);
            }}
            data-testid="pro-confirm-own"
          >
            {t("pro.confirm.useOwn", { email })}
          </Button>
          {onCancel && <CancelLink onCancel={onCancel} />}
        </form>
      ) : (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button size="sm" loading={busy === "send"} onClick={() => void send()} data-testid="pro-confirm-send">
            {t("pro.confirm.send")}
          </Button>
          {other && (
            <Button
              variant="link-secondary"
              size="sm"
              className="text-xs"
              disabled={busy !== null}
              onClick={() => {
                setError(null);
                setAddress("");
              }}
              data-testid="pro-confirm-other"
            >
              {t("pro.confirm.other")}
            </Button>
          )}
          {onCancel && <CancelLink onCancel={onCancel} />}
        </div>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-2 text-xs text-destructive-ink" data-testid="pro-confirm-error">
          {error}
        </p>
      )}
    </div>
  );
}

function CancelLink({ onCancel }: { onCancel: () => void }) {
  return (
    <Button type="button" variant="link-secondary" size="sm" className="text-xs" onClick={onCancel} data-testid="pro-confirm-cancel">
      {t("common.cancel")}
    </Button>
  );
}

/**
 * A checkout open in the browser: once it's paid, the confirmation takes this line's place (asked when the window comes
 * back to the front, and on Check again). Its refusals are said here: in the setup, snacks are behind the dialog.
 */
export function ProPending() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = async () => {
    setBusy(true);
    setError(await checkPurchase());
    setBusy(false);
  };
  return (
    <div className="py-3" data-testid="plan-pending">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t("pro.pending.title")}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("pro.pending.body")}</p>
        </div>
        <Button variant="outline" size="sm" loading={busy} onClick={() => void check()} data-testid="plan-check">
          {t("pro.pending.check")}
        </Button>
      </div>
      <Button variant="link" size="sm" className="mt-1 text-xs" onClick={() => void checkout().then(setError)} data-testid="plan-reopen">
        {t("pro.pending.reopen")}
      </Button>
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive-ink">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Plan 344: paid, and not Pro here yet. With an email account it starts by itself (asked as this shows, and when the
 * window comes back); a start that failed says why, with Try again. Without one, it waits for an account to be added
 * (plan 347: never in a dev demo's simulated purchase, which starts for the demo's first account).
 */
export function ProStarting({ needsAccount }: { needsAccount: boolean }) {
  const hidden = useApp(aiHidden);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setBusy(true);
    setError(await checkPurchase());
    setBusy(false);
  };
  useEffect(() => {
    if (!needsAccount) void start();
  }, [needsAccount]);
  if (needsAccount)
    return (
      <div className="flex items-start gap-4 py-3" data-testid="plan-starting-no-owner">
        <p className="min-w-0 flex-1 text-sm font-medium">{t("pro.paid.title")}</p>
        <Button variant="outline" size="sm" onClick={() => setApp({ dialog: "addAccount" })} data-testid="plan-starting-add-account">
          {t("pro.paid.confirm")}
        </Button>
      </div>
    );
  return (
    <div className="py-3" data-testid="plan-starting" aria-busy={busy}>
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-medium">
            {!error && <Spinner className="size-3.5 text-muted-foreground" />}
            {t("pro.starting.title")}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t(hidden ? "pro.starting.bodyNoAi" : "pro.starting.body")}</p>
        </div>
        {error && (
          <Button variant="outline" size="sm" loading={busy} onClick={() => void start()} data-testid="plan-starting-retry">
            {t("pro.starting.retry")}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive-ink">
          {error}
        </p>
      )}
    </div>
  );
}

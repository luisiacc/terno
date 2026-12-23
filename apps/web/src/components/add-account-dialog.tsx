import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { Input } from "@terno/ui/components/input";
import { Label } from "@terno/ui/components/label";
import { NumberField } from "@terno/ui/components/number-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { RadioCard, RadioGroup } from "@terno/ui/components/radio-group";
import { SocialButton } from "@terno/ui/components/social-button";
import { ArrowLeft, CalendarDays, Mail } from "@terno/ui/icons";
import { unhandled, type SignInMethod } from "@terno/core";
import { t } from "@terno/i18n";
import { addRequest, adviceFor, EMPTY_IMAP_FORM, withEmail, withServer, type ImapForm, type ServerField } from "@terno/mail/imap-form";
import { microsoftDomain, serversFor } from "@terno/mail/mail-servers";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@terno/ui/lib/utils";
import { finishCalendarOffer } from "~/calendar/calendar-offer";
import { calendarsOffered } from "~/calendar/connect";
import { NO_ATTEMPT, type ConnectAttempt, type ConnectPlace } from "~/lib/connect-attempt";
import { hideFocusRing } from "~/lib/focus-ring";
import { openLink } from "~/lib/open-link";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { setApp, useApp } from "~/state/app";
import { DesktopOnly } from "~/lib/web-parts";
import { attemptError } from "~/lib/sign-in";
import { windowChoices, windowLabel } from "~/lib/settings-values";
import { updateSettings } from "~/lib/update-settings";

const WEB = import.meta.env.VITE_TARGET === "web";

/** a port fits five digits: it never shrinks beside its host, and has no spinner to cover them */
/** a port: five digits beside the host, no steppers (nobody steps to a port); the arrow keys still do */
const PORT = { className: "w-16 shrink-0", inputClassName: "px-1.5 text-center", steppers: false, min: 1, max: 65535, format: { useGrouping: false } } as const;

/** plan 259, 387: Outlook.com's domains (it connects with Microsoft), from the shared list */
export { microsoftDomain };

/** the ways in that sign in in the browser: Google, and on the desktop Microsoft (plan 259: the web's waits for its stage 4) */
type BrowserMethod = Exclude<SignInMethod, "password">;
const BROWSER_METHODS: readonly BrowserMethod[] = WEB ? ["google"] : ["google", "microsoft"];

function browserButton(method: BrowserMethod) {
  switch (method) {
  case "google": return { label: t("account.continueGoogle"), testId: "connect-gmail" };
  case "microsoft": return { label: t("account.continueMicrosoft"), testId: "connect-microsoft" };
  default: return unhandled(method);
  }
}

/** a failure under a form taller than its window is brought into view as it comes, or comes back (plan 498) */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: "nearest" });

/** What the add-account form holds: kept by its host, so the first-run setup keeps it across Back (memory only, never stored). */
export interface AccountDraft {
  /** null: not chosen yet, the default sync window (read when the host has it) */
  picked: number | null;
  /** plan 533: the calendar too; null: as it was picked last time (read when the host has it) */
  calendar: boolean | null;
  /** plan 276: the ways in, or the IMAP form (the first run comes back to the step it left) */
  way: "choose" | "imap";
  /** plan 498: the phone's form as data: the servers typed by hand stay when the address changes */
  form: ImapForm;
}

export const EMPTY_ACCOUNT_DRAFT: AccountDraft = { picked: null, calendar: null, way: "choose", form: EMPTY_IMAP_FORM };

export function AddAccountDialog() {
  const open = useApp((s) => s.dialog === "addAccount");
  const [draft, setDraft] = useState(EMPTY_ACCOUNT_DRAFT);
  const [attempt, setAttempt] = useState(NO_ATTEMPT);
  // a sign-in finishing after this dialog went (closed while the browser's page was open, another Add account opened
  // since) closes nothing (Codex review of plan 259 stage 3 #1)
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && setApp({ dialog: null })}>
      <DialogContent movable="add-account" className="max-h-[calc(100dvh-2rem-2*var(--dialog-shift,0px))] overflow-y-auto sm:max-w-md" data-testid="add-account-dialog">
        <DialogHeader>
          <DialogTitle>{t("account.addTitle")}</DialogTitle>
          <DialogDescription>{t("account.addDescription")}</DialogDescription>
        </DialogHeader>
        <AddAccountForm draft={draft} onDraft={setDraft} attempt={attempt} onAttempt={setAttempt} onDone={() => alive.current && setApp({ dialog: null })} />
      </DialogContent>
    </Dialog>
  );
}

/** the account's own words once it's in: and its calendar's, when that was asked for (plan 533) */
const connected = ({ email, calendar }: { email: string; calendar?: boolean }): string =>
  t(calendar === undefined ? "account.connected" : calendar ? "account.connectedCalendar" : "account.connectedNoCalendar", { email });

/**
 * Plan 533 (the owner): what the account brings in, as two small cards; what's picked is where the next one starts.
 * `ownKept`: the way in has no calendar to read, so it's one kept in Terno.
 */
function Bring({ calendar, ownKept, disabled, onPick }: { calendar: boolean; ownKept: boolean; disabled: boolean; onPick: (calendar: boolean) => void }) {
  const label = useId();
  const card = "h-16 min-w-0 flex-col items-center justify-center gap-1.5 px-2 text-sm [&_svg]:size-4.5 [&_svg]:text-muted-foreground data-checked:[&_svg]:text-foreground";
  return (
    <div className="grid gap-2">
      <Label id={label}>{t("account.bring.label")}</Label>
      <RadioGroup aria-labelledby={label} value={calendar} onValueChange={(v) => onPick(v as boolean)} onReselect={() => onPick(calendar)} disabled={disabled} className="grid grid-cols-2 gap-2" data-testid="account-bring">
        <RadioCard value={false} className={card} data-testid="account-bring-mail">
          <Mail aria-hidden />
          {t("account.bring.mail")}
        </RadioCard>
        <RadioCard value={true} className={card} data-testid="account-bring-calendar">
          <span aria-hidden className="flex items-center gap-1.5">
            <Mail />
            <CalendarDays />
          </span>
          {t("account.bring.calendar")}
        </RadioCard>
      </RadioGroup>
      {/* never let someone wait for their iCloud events: IMAP carries mail alone */}
      {ownKept && calendar && <p className="text-xs text-muted-foreground" data-testid="account-bring-imap">{t("account.bring.imap")}</p>}
    </div>
  );
}

interface FormProps {
  draft: AccountDraft;
  onDraft: (update: (d: AccountDraft) => AccountDraft) => void;
  /** connected: the host closes, or (gone meanwhile) keeps its books: the first run is finished all the same */
  onDone: () => void;
  /** the connection in flight, or how the last one failed: the host's too (the setup holds Back and Skip meanwhile) */
  attempt: ConnectAttempt;
  onAttempt: (attempt: ConnectAttempt) => void;
}

/**
 * The sync window, then the ways in (Google, Microsoft, Other mail account), or the IMAP form once Other mail account is
 * chosen (plan 276): the add-account dialog's body, and the first-run setup's last step (plan 98).
 */
export function AddAccountForm({ draft, onDraft, attempt, onAttempt, onDone }: FormProps) {
  const imapHere = useApp((s) => s.host?.capabilities.imap ?? true);
  const generalWindow = useApp((s) => s.settings?.syncWindowDays ?? 180);
  const syncWindowDays = draft.picked ?? generalWindow;
  // plan 533: until it's picked once, as Calendar is on this device; the web's Google sign-in is mail's alone
  const offered = useApp(calendarsOffered) && !WEB;
  const last = useApp((s) => s.settings?.addAccountCalendar ?? s.settings?.calendarEnabled ?? false);
  const calendar = draft.calendar ?? last;
  /** what every way in is asked for */
  const asked = { syncWindowDays, ...(offered && calendar && { calendar: true }) };
  const form = draft.form;
  const way = draft.way;
  const { busy, from, error } = attempt;
  /** moved between the steps since mounting: only then does a step come in moving, and take focus (plan 276) */
  const [moved, setMoved] = useState(false);
  const hintId = useId();
  const passwordHelpId = useId();
  const emailField = useRef<HTMLInputElement>(null);
  const imapButton = useRef<HTMLButtonElement>(null);
  const hintButton = useRef<HTMLButtonElement>(null);
  const edit = (change: (form: ImapForm) => ImapForm) => onDraft((d) => ({ ...d, form: change(d.form) }));
  const server = (field: ServerField, text: string) => edit((f) => withServer(f, field, text));
  const setPicked = (picked: number) => onDraft((d) => ({ ...d, picked }));
  const pickCalendar = (next: boolean) => {
    // a refusal may have asked for just this change
    onAttempt(NO_ATTEMPT);
    onDraft((d) => ({ ...d, calendar: next }));
    void updateSettings({ addAccountCalendar: next });
  };
  const go = (next: AccountDraft["way"]) => {
    setMoved(true);
    onAttempt(NO_ATTEMPT);
    onDraft((d) => ({ ...d, way: next }));
  };

  // a step chosen here takes focus: the caret in Email, or back on Other mail account (no ring: the app moved it, plan 54)
  useEffect(() => {
    if (!moved) return;
    if (way === "imap") emailField.current?.focus();
    else {
      hideFocusRing();
      imapButton.current?.focus();
    }
  }, [way, moved]);

  // the web signs in with Google's popup, which needs the click's activation: have the script ready before it
  useEffect(() => {
    if (WEB) void import("~/web/google").then((g) => g.preloadGoogle()).catch(() => {});
  }, []);

  const connect = async (method: BrowserMethod) => {
    switch (method) {
    case "google": return WEB ? (await import("~/web/google")).connectGmailWeb(undefined, undefined, { syncWindowDays }) : client.call("accounts.connectGmail", asked);
    case "microsoft": return client.call("accounts.connectMicrosoft", asked);
    default: return unhandled(method);
    }
  };

  // plans 259, 498: an address that signs in instead, where this build can: Outlook.com with Microsoft, Gmail with Google
  const adviceNow = (email: string) => adviceFor(serversFor(email), BROWSER_METHODS);
  const advice = adviceNow(form.email);

  /** one connection at a time, whichever way: how it ends is the host's, whatever became of this form meanwhile */
  const run = async (started: ConnectAttempt & { busy: SignInMethod }, work: () => Promise<string>) => {
    onAttempt(started);
    let failed: ConnectAttempt["error"] = null;
    try {
      snack.success(await work());
      // plan 542: they were asked here, whichever they left it on
      if (offered) finishCalendarOffer();
      onDone();
    } catch (error) {
      failed = { method: started.busy, text: attemptError(error) };
    }
    // the hint goes once it settles if the address was edited away meanwhile: focus on its button goes back to Email
    if (started.from === "hint" && hintButton.current && document.activeElement === hintButton.current && adviceNow(emailField.current?.value ?? "")?.kind !== "signIn") emailField.current?.focus();
    onAttempt({ ...NO_ATTEMPT, from: started.from, error: failed });
  };

  const connectWith = (method: BrowserMethod, from: ConnectPlace = "buttons", domain: string | null = null) =>
    run({ busy: method, from, domain, error: null }, async () => connected(await connect(method)));

  const addImap = () =>
    run({ ...NO_ATTEMPT, busy: "password" }, async () => t("account.connectedSyncing", { email: (await client.call("accounts.addImap", { ...addRequest(form), ...asked })).email }));

  const failure = error && (
    <div ref={intoView} role="alert" className="text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="add-account-error">
      <p className="text-destructive-ink">{error.text.message}</p>
      {error.text.detail && <p className="text-muted-foreground">{error.text.detail}</p>}
    </div>
  );

  // where the host can't do IMAP (the web without it), the Mac download says where it can
  const imapShown = imapHere || !DesktopOnly;
  // a sign-in the hint started keeps the hint (and its spinner) even if the address was edited away meanwhile
  const suits = advice?.kind === "signIn" ? advice : null;
  const hint = busy !== null && busy !== "password" && from === "hint" && attempt.domain !== null ? { method: busy, domain: attempt.domain } : suits;
  // said beside a hint too: someone with a Gmail address may still want IMAP (plan 498, Codex's critique #6)
  const appPassword = serversFor(form.email)?.appPassword ?? null;

  const choose = (
    <>
      {/* stacked: side by side, "Continue with Microsoft" overflows the first-run's column and longer translations */}
      <div className="flex flex-col gap-2">
        {BROWSER_METHODS.map((method) => {
          const b = browserButton(method);
          return (
            <SocialButton key={method} brand={method} onClick={() => void connectWith(method)} focusableWhenDisabled disabled={busy !== null} loading={busy === method && from === "buttons"} data-testid={b.testId}>
              {b.label}
            </SocialButton>
          );
        })}
        {imapShown && (
          <Button ref={imapButton} variant="outline" size="lg" className="w-full" onClick={() => go("imap")} focusableWhenDisabled disabled={busy !== null} data-testid="connect-imap">
            <Mail /> {t("account.otherMail")} <span className="font-normal text-muted-foreground">{t("account.otherMailKind")}</span>
          </Button>
        )}
      </div>
      {error && error.method !== "password" && from === "buttons" && failure}
      {!imapShown && DesktopOnly && <DesktopOnly feature="imap" />}
    </>
  );

  const imap = (
    <>
      <Button variant="link-secondary" className="justify-self-start" onClick={() => go("choose")} focusableWhenDisabled disabled={busy !== null} data-testid="imap-back">
        <ArrowLeft /> {t("account.chooseAnother")}
      </Button>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy === null) void addImap();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2 space-y-1">
            <Label htmlFor="acc-email">{t("account.email")}</Label>
            <Input ref={emailField} id="acc-email" data-testid="imap-email" type="email" required value={form.email} onChange={(e) => edit((f) => withEmail(f, e.target.value))} placeholder={t("account.email.placeholder")} aria-describedby={hint ? hintId : undefined} />
            {hint && (
              <p id={hintId} className="text-xs leading-relaxed text-muted-foreground" data-testid={`imap-${hint.method}-hint`}>
                {t(hint.method === "google" ? "account.imapGoogle" : "account.imapMicrosoft", { domain: hint.domain })}{" "}
                <Button ref={hintButton} variant="link" className="text-xs" focusableWhenDisabled disabled={busy !== null} loading={busy === hint.method && from === "hint"} onClick={() => void connectWith(hint.method, "hint", hint.domain)} data-testid={`imap-${hint.method}-connect`}>
                  {browserButton(hint.method).label}
                </Button>
              </p>
            )}
            {/* under the address even once it's edited away from that domain (Codex review round 2 #2) */}
            {error && from === "hint" && failure}
          </div>
          <div className="space-y-1">
            <Label htmlFor="acc-name">{t("account.yourName")}</Label>
            <Input id="acc-name" value={form.name} onChange={(e) => edit((f) => ({ ...f, name: e.target.value }))} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="acc-pass">{t("account.appPassword")}</Label>
            <Input id="acc-pass" data-testid="imap-password" type="password" required value={form.password} onChange={(e) => edit((f) => ({ ...f, password: e.target.value }))} aria-describedby={appPassword ? passwordHelpId : undefined} />
          </div>
          {/* plan 498: what it is and where it's made, for a provider known to ask for one; across both fields, to read on a line or two */}
          {appPassword && (
            <p id={passwordHelpId} className="col-span-2 -mt-1.5 text-xs leading-relaxed text-muted-foreground" data-testid="imap-app-password-help">
              {t("account.appPasswordHelp", { provider: appPassword.provider })}{" "}
              <Button variant="link" className="text-xs" onClick={() => openLink(appPassword.url)} data-testid="imap-app-password-make">
                {t("account.makeAppPassword")}
              </Button>
            </p>
          )}
          <div className="col-span-2 space-y-1">
            <Label htmlFor="acc-imap">{t("account.imapServer")}</Label>
            <div className="flex gap-1.5">
              <Input id="acc-imap" data-testid="imap-host" required value={form.servers.imap.host} onChange={(e) => server("imapHost", e.target.value)} />
              <NumberField aria-label={t("account.imapPort")} {...PORT} value={form.servers.imap.port} onValueChange={(port) => port !== form.servers.imap.port && server("imapPort", String(port ?? 0))} />
            </div>
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="acc-smtp">{t("account.smtpServer")}</Label>
            <div className="flex gap-1.5">
              <Input id="acc-smtp" data-testid="smtp-host" required value={form.servers.smtp.host} onChange={(e) => server("smtpHost", e.target.value)} />
              <NumberField aria-label={t("account.smtpPort")} {...PORT} value={form.servers.smtp.port} onValueChange={(port) => port !== form.servers.smtp.port && server("smtpPort", String(port ?? 0))} />
            </div>
          </div>
        </div>
        <Button type="submit" className="w-full" focusableWhenDisabled disabled={busy !== null} loading={busy === "password"} data-testid="imap-submit">
          {t("account.connectAccount")}
        </Button>
        {error?.method === "password" && failure}
      </form>
    </>
  );

  return (
    <>
      {offered && <Bring calendar={calendar} ownKept={way === "imap" && !hint} disabled={busy !== null} onPick={pickCalendar} />}
      {/* asked once, for whichever way the account connects; it stays put while the steps change under it */}
      <div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="acc-window">{t("account.window.label")}</Label>
          <Select value={String(syncWindowDays)} onValueChange={(v) => setPicked(Number(v))} items={windowChoices(generalWindow).map((d) => ({ value: String(d), label: windowLabel(d) }))} disabled={busy !== null}>
            <SelectTrigger id="acc-window" size="sm" aria-describedby="acc-window-help" className="min-w-40" data-testid="sync-window-choice">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {windowChoices(generalWindow).map((d) => (
                <SelectItem key={d} value={String(d)} data-testid={`sync-window-${d}`}>
                  {windowLabel(d)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {/* plan 501: "the last 180 days" read as the older mail going away */}
        <p id="acc-window-help" className="mt-1.5 text-xs text-muted-foreground">{t("account.window.older")}</p>
      </div>
      {/* keyed by step: chosen here, the new one comes in as the first run's steps do (one --motion-base fade and a 6 px
          slide from the side it came from, nothing fading out); opened or restored, it's simply there */}
      <div
        key={way}
        data-way={way}
        data-testid="add-account-way"
        className={cn("grid gap-4", moved && "animate-in fade-in-0 duration-base ease-motion", moved && (way === "imap" ? "slide-in-from-right-1.5" : "slide-in-from-left-1.5"))}
      >
        {way === "imap" && imapShown ? imap : choose}
      </div>
    </>
  );
}

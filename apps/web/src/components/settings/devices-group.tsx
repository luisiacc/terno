import { DATED_MUTE_PAIRS_MAX, DATED_MUTES_MAX, FAVORITES_MAX, MAX_CUSTOM_THEMES, NOT_NEWSLETTERS_MAX, PAIR_CODE_DIGITS, PERSON_RULES_MAX, SHOWN_SENDERS_MAX, SNIPPETS_MAX, type DevicesState, type DevicesStatus, type DeviceView, type JoiningView, type PairingView } from "@terno/core";
import { t } from "@terno/i18n";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@terno/ui/components/alert-dialog";
import { Button } from "@terno/ui/components/button";
import { Checkbox } from "@terno/ui/components/checkbox";
import { Input } from "@terno/ui/components/input";
import { Spinner } from "@terno/ui/components/spinner";
import { Switch } from "@terno/ui/components/switch";
import { useEffect, useId, useRef, useState } from "react";
import {
  cancelPairing,
  enterCode,
  joinAgain,
  listDevicesNow,
  readDevices,
  removeDevice,
  restoreOwnSettings,
  sendStepUpCode,
  setDevicesSwitch,
  signOutOtherDevices,
  startOver,
  switchToCode,
  useDevicesAsk,
  verifyStepUpCode,
  type DevicesOutcome,
} from "~/lib/devices";
import { calendarDay, dayDate } from "~/lib/format";
import { snack } from "~/lib/snack";
import { useApp } from "~/state/app";
import { deviceWhen, DevicesNotices } from "../devices-notices";
import { ProConfirm, type CodeVia } from "../pro-confirm";
import { SettingsGroup, SettingsNote, SettingsRow } from "./parts";

/**
 * Plan 320 §3.5, §4.3–4.4, §4.7, §12 (plan 348 §3, §6): Settings → My Account → Devices. Under Pro (and once Pro ended,
 * to say syncing stopped); nothing shows without a Terno account or Pro, where Pro's card above says what to do. A list,
 * never a place to add one: a device signed in to the account joins by itself (§4.7), and what that asks of this Mac
 * (its own join's steps, the code prompt, "{device} was added") shows here. The backend holds every step: this draws
 * its state and asks it to act, a code to the Terno account first when it asks.
 */

/** plan 348 §5: what a first join's union past a limit left out, said per record kind (a kind with no line says nothing) */
const NOT_ADDED: Readonly<Record<string, (count: number) => string>> = {
  snippet: (count) => t("devices.notAdded.snippet", { count, max: SNIPPETS_MAX }),
  theme: (count) => t("devices.notAdded.theme", { count, max: MAX_CUSTOM_THEMES }),
  favFolders: (count) => t("devices.notAdded.favFolders", { count, max: FAVORITES_MAX }),
  mute: (count) => t("devices.notAdded.mute", { count, max: DATED_MUTES_MAX }),
  mutePair: (count) => t("devices.notAdded.mutePair", { count, max: DATED_MUTE_PAIRS_MAX }),
  shown: (count) => t("devices.notAdded.shown", { count, max: SHOWN_SENDERS_MAX }),
  person: (count) => t("devices.notAdded.person", { count, max: PERSON_RULES_MAX }),
  notNewsletter: (count) => t("devices.notAdded.notNewsletter", { count, max: NOT_NEWSLETTERS_MAX }),
};

/** where the group shows at all */
const SHOWN: ReadonlySet<DevicesStatus> = new Set(["off", "paired", "lapsed", "gone", "setUpElsewhere", "removed"]);
export const devicesShown = (state: DevicesState): boolean => SHOWN.has(state.status);

function seenLine(seenAt: number | null): string {
  if (seenAt === null) return t("devices.seen.never");
  const day = calendarDay(seenAt);
  return "day" in day ? t(day.day === "today" ? "devices.seen.today" : "devices.seen.yesterday") : t("devices.seen.on", { date: day.date });
}

const nameOf = (d: DeviceView) => (d.self ? t("devices.thisMac") : (d.name ?? t("devices.unnamed")));

/** "This Mac" first, then the others by name (one not yet named last) */
function ordered(devices: DeviceView[]): DeviceView[] {
  const rank = (d: DeviceView) => (d.self ? 0 : d.name ? 1 : 2);
  return [...devices].sort((a, b) => rank(a) - rank(b) || (a.name ?? "").localeCompare(b.name ?? "") || a.addedAt - b.addedAt);
}

export function DevicesGroup() {
  const state = useApp((s) => s.devices);
  // Devices opening: the server's list and a pull while paired (nothing is sent for one device)
  useEffect(() => void readDevices(), []);
  if (!devicesShown(state)) return null;
  return <Devices state={state} />;
}

function Devices({ state }: { state: DevicesState }) {
  const [error, setError] = useState<string | null>(null);
  /** the action a code to the Terno account comes before (asked again once the code checks out) */
  const [stepUp, setStepUp] = useState<(() => Promise<unknown>) | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Remove's confirm, and whether It was lost or stolen starts chosen (Not you?) */
  const [removing, setRemoving] = useState<{ device: DeviceView; lost: boolean } | null>(null);
  const [startingOver, setStartingOver] = useState(false);
  /** a code refused because the account was set up elsewhere: Start over is offered here too */
  const [offerStartOver, setOfferStartOver] = useState(false);

  const { status, pairing, joining } = state;

  /**
   * runs an action; a refusal is said under the group, or asks for a code first and then runs it again (`again`: what
   * comes back instead after the code, for an action that's confirmed before it runs)
   */
  const act = async (name: string, work: () => Promise<DevicesOutcome>, again?: () => Promise<unknown>): Promise<DevicesOutcome> => {
    setBusy(name);
    setError(null);
    const done = await work();
    setBusy(null);
    if (!done.ok) {
      if (done.stepUp) setStepUp(() => again ?? (() => act(name, work)));
      else setError(done.error);
      if (done.kind === "alreadyInitialized") setOfferStartOver(true);
    }
    return done;
  };

  const via: CodeVia = {
    send: () => sendStepUpCode(),
    verify: async (code) => {
      const why = await verifyStepUpCode(code);
      if (!why && stepUp) {
        setStepUp(null);
        void stepUp();
      }
      return why;
    },
  };

  /** this Mac is one of the account's devices (it reads their list with no code) */
  const member = status === "paired" || status === "lapsed";
  /**
   * Start over's confirm, only over the account's devices as the server lists them now (plan 348's code review, A15): a
   * list that couldn't be read says why under the group, or asks for the code and reads again, and the confirm waits
   */
  const confirmStartOver = async () => {
    const listed = await act("list", listDevicesNow, confirmStartOver);
    if (listed.ok) setStartingOver(true);
  };
  /**
   * Start over: a Mac that isn't a member confirms who it is first (the list needs the code: one that has run out, on the
   * server's clock as this window reads it, counts as none, G13), then reads the devices and confirms with them listed;
   * a code asked again after the confirm comes back to the confirm, never straight to the act
   */
  const beginStartOver = () => {
    setError(null);
    if (!member && (state.stepUpUntil === null || state.stepUpUntil <= Date.now())) setStepUp(() => confirmStartOver);
    else void confirmStartOver();
  };
  const signOutOthers = async () => {
    setBusy("signOutOthers");
    setError(null);
    const done = await signOutOtherDevices();
    setBusy(null);
    if (done.ok) {
      snack(t("devices.signedOutOthers", { count: done.ended }));
      useDevicesAsk.setState({ notMe: false });
      if (state.pairing?.role === "opener") void cancelPairing();
    } else if (done.stepUp) setStepUp(() => signOutOthers);
    else setError(done.error);
  };
  /** Remove's confirm for a device on the list, or one only a notice names yet (its record not read) */
  const openRemove = (installId: string, lost: boolean) => {
    const notice = state.added.find((a) => a.installId === installId);
    const device = state.devices.find((d) => d.installId === installId) ?? { installId, name: notice?.name ?? null, addedAt: notice?.at ?? 0, seenAt: null, self: false };
    setRemoving({ device, lost });
  };

  // §4.7 item 7: what the main window's notices handed here (Not you?, Sign out all other devices), done once
  const ask = useDevicesAsk((s) => s.ask);
  useEffect(() => {
    if (!ask) return;
    useDevicesAsk.setState({ ask: null });
    document.querySelector('[data-testid="devices-group"]')?.scrollIntoView({ block: "nearest" });
    if ("remove" in ask) openRemove(ask.remove, true);
    else if ("signOutOthers" in ask) void signOutOthers();
  }, [ask]);

  const errorLine = error && (
    <p role="alert" className="py-2.5 text-xs text-destructive-ink" data-testid="devices-error">
      {error}
    </p>
  );

  /** a code to the Terno account, in place, before what asked for it */
  const stepUpPanel = stepUp && (
    <div data-testid="devices-step-up">
      <ProConfirm reason="stepUp" email={state.account ?? ""} via={via} onCancel={() => setStepUp(null)} />
    </div>
  );

  /** this Mac joining by itself (§4.7), or with a code (item 5) */
  const joiningPanel = !stepUp && (joining || pairing?.role === "joiner") && <Joining joining={joining} pairing={pairing?.role === "joiner" ? pairing : null} account={state.account ?? ""} busy={busy} act={act} />;

  const stopped = status === "lapsed" || status === "gone";
  const joinRanOut = joining?.phase === "failed" && joining.failure !== "mailbox";

  return (
    <>
      <SettingsGroup find="myAccount.devices" title={t("devices.title")} testId="devices-group" footer={t("devices.footer")}>
        {/* the banners at the top of the group too, their icon and text on the rows' content line */}
        <DevicesNotices className="-mx-2.5 my-2" onNotYou={(notice) => openRemove(notice.installId, true)} onSignOutOthers={() => void signOutOthers()} onError={setError} signingOut={busy === "signOutOthers"} />
        {stopped && <SettingsNote testId="devices-stopped">{t("devices.stopped")}</SettingsNote>}

        {status === "off" && !joining && !stepUp && (
          <div className="min-h-11 py-2.5" data-testid="devices-off">
            <p className="text-sm font-medium">{t("devices.off.title")}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("devices.off.hint")}</p>
          </div>
        )}

        {(status === "setUpElsewhere" || status === "removed") && (
          <div className="flex min-h-11 items-center py-2.5" data-testid="devices-stopped-here" data-status={status}>
            <p className="min-w-0 flex-1 text-sm">{t(status === "removed" ? "devices.removed" : "devices.setUpElsewhere")}</p>
          </div>
        )}

        {/* a device just added (marked New) is removed as Not you? would: It was lost or stolen chosen */}
        {member && <DeviceList state={state} onRemove={(device) => setRemoving({ device, lost: state.added.some((a) => a.installId === device.installId) })} />}
        {joiningPanel}
        {stepUpPanel}
        {errorLine}

        {status === "paired" && (
          <>
            <SettingsRow find="myAccount.devices.shareAi" label={t("devices.shareAi")} testId="devices-share-ai">
              {(a) => <Switch {...a} data-testid="devices-share-ai-switch" checked={state.switches.shareAiWork} onCheckedChange={(on) => void act("switch", () => setDevicesSwitch("shareAiWork", on))} />}
            </SettingsRow>
            <SettingsRow find="myAccount.devices.syncSettings" label={t("devices.syncSettings")} hint={t("devices.syncSettings.hint")} testId="devices-sync-settings">
              {(a) => <Switch {...a} data-testid="devices-sync-settings-switch" checked={state.switches.syncSettings} onCheckedChange={(on) => void act("switch", () => setDevicesSwitch("syncSettings", on))} />}
            </SettingsRow>
            {state.restoreUntil !== null && (
              <div className="flex min-h-11 items-center gap-4 py-2.5" data-testid="devices-joined">
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">{[t("devices.joined"), ...state.notAdded.flatMap((n) => NOT_ADDED[n.kind]?.(n.count) ?? [])].join(" ")}</p>
                <Button
                  variant="outline"
                  size="sm"
                  loading={busy === "restore"}
                  onClick={() => void act("restore", restoreOwnSettings).then((done) => done.ok && snack(t("devices.restored")))}
                  data-testid="devices-restore"
                >
                  {t("devices.restore")}
                </Button>
              </div>
            )}
            {state.aloneUntil !== null && <SettingsNote testId="devices-alone">{t("devices.alone")}</SettingsNote>}
          </>
        )}

        {(member || status === "setUpElsewhere" || status === "removed" || joinRanOut || (status === "off" && offerStartOver)) && !stepUp && (
          <div className="flex min-h-11 items-center gap-4 py-2.5">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">{t("devices.startOver.hint")}</p>
            <Button variant="link-secondary" size="sm" className="text-xs" loading={busy === "startOver"} onClick={beginStartOver} data-testid="devices-start-over">
              {t("devices.startOver")}
            </Button>
          </div>
        )}
      </SettingsGroup>

      <RemoveConfirm
        asked={removing}
        onClose={() => setRemoving(null)}
        onConfirm={(device, lostOrStolen) => void act("remove", () => removeDevice(device.installId!, lostOrStolen))}
      />
      <Confirm
        open={startingOver}
        onOpenChange={setStartingOver}
        testId="devices-start-over-confirm"
        title={t("devices.startOver.title")}
        body={t("devices.startOver.body")}
        confirm={t("devices.startOver")}
        onConfirm={() => void act("startOver", startOver, confirmStartOver)}
      >
        {state.devices.some((d) => !d.self) && (
          <ul className="grid gap-1.5 text-sm" data-testid="devices-start-over-list">
            {ordered(state.devices)
              .filter((d) => !d.self)
              .map((d, i) => (
                <li key={d.installId ?? i} className="flex items-baseline justify-between gap-4">
                  <span className="min-w-0 truncate">{nameOf(d)}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{seenLine(d.seenAt)}</span>
                </li>
              ))}
          </ul>
        )}
      </Confirm>
    </>
  );
}

/**
 * "This Mac" first, then the others with when each was added and last seen, each with Remove. One just added (a notice
 * not dismissed) is marked New; two with the same computer name say the time each was added (the staging run).
 */
function DeviceList({ state, onRemove }: { state: DevicesState; onRemove: (device: DeviceView) => void }) {
  const listed = ordered(state.devices);
  // the server's list not read yet (or unreachable): this Mac still shows
  const current: DeviceView[] = listed.some((d) => d.self) ? listed : [{ installId: state.self.installId, name: state.self.name, addedAt: 0, seenAt: null, self: true }, ...listed];
  // one added that has left again keeps its row while its notice stands: when it was added, and Remove as Not you? (with
  // It was lost or stolen, the key changes), never hidden behind "N devices were added" (the Codex review)
  const left = new Set<string>();
  const gone: DeviceView[] = state.added
    .filter((a) => !current.some((d) => d.installId === a.installId))
    .map((a) => {
      left.add(a.installId);
      return { installId: a.installId, name: a.name, addedAt: a.at, seenAt: null, self: false };
    });
  const rows = [...current, ...gone];
  const computer = (d: DeviceView) => (d.self ? state.self.name : d.name) || null;
  const names = rows.map(computer);
  const fresh = new Set(state.added.map((a) => a.installId));
  return rows.map((d, i) => {
    const name = nameOf(d);
    const own = computer(d);
    const twin = own !== null && names.filter((n) => n === own).length > 1;
    const added = d.addedAt ? (twin ? t("devices.addedWhen", { when: deviceWhen(d.addedAt) }) : t("devices.addedOn", { date: dayDate(d.addedAt) })) : null;
    const isNew = !d.self && !!d.installId && fresh.has(d.installId);
    const hint = d.self ? [state.self.name || null, added] : [isNew ? t("devices.new") : null, added, d.installId && left.has(d.installId) ? t("devices.left") : seenLine(d.seenAt)];
    return (
      <div key={d.installId ?? i} className="flex min-h-11 items-center gap-4 py-2.5" data-testid="devices-row" data-self={d.self || undefined}>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{name}</p>
          {hint.some(Boolean) && <p className="mt-0.5 truncate text-xs text-muted-foreground">{hint.filter(Boolean).join(" · ")}</p>}
        </div>
        {!d.self && d.installId && (
          <Button variant="link-secondary" size="sm" className="text-xs" aria-label={t("devices.remove.label", { device: name })} onClick={() => onRemove(d)} data-testid="devices-remove">
            {t("devices.remove")}
          </Button>
        )}
      </div>
    );
  });
}

/**
 * §4.7 item 7, this Mac joining the account's devices by itself (N): adding, waiting for one of the others (Use a code
 * instead after 2 minutes), a code to the account first, or why it stopped (Try again, or a code); item 5: the code
 * shown on another device, typed here, then This device is synced.
 */
function Joining({ joining, pairing, account, busy, act }: { joining: JoiningView | null; pairing: PairingView | null; account: string; busy: string | null; act: (name: string, work: () => Promise<DevicesOutcome>) => Promise<DevicesOutcome> }) {
  if (pairing?.phase === "added")
    return (
      <div className="flex min-h-11 items-center gap-4 py-2.5" data-testid="devices-join" data-phase="added">
        <p role="status" className="min-w-0 flex-1 text-sm">
          {t("devices.joining.done")}
        </p>
        <Button variant="outline" size="sm" onClick={() => void cancelPairing()} data-testid="devices-join-done">
          {t("devices.done")}
        </Button>
      </div>
    );
  if (pairing || joining?.phase === "code") return <CodeField pairing={pairing} codeShowing={joining?.codeShowing ?? true} mailboxFailed={joining?.failure === "mailbox"} />;
  if (!joining) return null;

  const codeInstead = joining.offerCode && (
    <Button variant="outline" size="sm" loading={busy === "useCode"} onClick={() => void act("useCode", switchToCode)} data-testid="devices-use-code">
      {t("devices.joining.useCode")}
    </Button>
  );

  if (joining.phase === "stepUp") {
    // the join was refused for an older sign-in: a code to the account, then the join asks again
    const via: CodeVia = {
      send: () => sendStepUpCode(),
      verify: async (code) => {
        const why = await verifyStepUpCode(code);
        if (!why) void act("joinAgain", joinAgain);
        return why;
      },
    };
    return (
      <div data-testid="devices-joining" data-phase="stepUp">
        <ProConfirm reason="stepUp" email={account} via={via} body={t("devices.joining.stepUp.body")} />
      </div>
    );
  }

  if (joining.phase === "failed") {
    const mailbox = joining.failure === "mailbox";
    return (
      <div className="py-3" data-testid="devices-joining" data-phase="failed" data-failure={joining.failure ?? undefined}>
        <p role="alert" className="text-sm">
          {t(mailbox ? "devices.joining.mailbox" : joining.failure === "ended" ? "devices.joining.ended" : "devices.joining.expired")}
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {!mailbox && (
            <Button variant="outline" size="sm" loading={busy === "joinAgain"} onClick={() => void act("joinAgain", joinAgain)} data-testid="devices-join-again">
              {t("devices.joining.tryAgain")}
            </Button>
          )}
          {codeInstead}
        </div>
      </div>
    );
  }

  // adding (the key is here) or waiting for one of the other devices
  return (
    <div className="flex min-h-11 items-center gap-4 py-2.5" data-testid="devices-joining" data-phase={joining.phase}>
      <p role="status" className="min-w-0 flex-1 text-sm">
        {t(joining.phase === "adding" ? "devices.joining.adding" : "devices.joining.waiting")}
      </p>
      {/* at the end, so the line keeps its neighbours' content edge */}
      {!codeInstead && <Spinner aria-hidden className="size-3.5 text-muted-foreground" />}
      {codeInstead}
    </div>
  );
}

/**
 * §4.7 item 5, on N: the code shown on the other device, one field, sent as the sixth digit is typed (§4.3); after the
 * mailbox couldn't confirm this device, why it's a code now, above the field (the code review, G11)
 */
function CodeField({ pairing, codeShowing, mailboxFailed }: { pairing: PairingView | null; codeShowing: boolean; mailboxFailed: boolean }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const hint = useId();
  const errorId = useId();
  const label = useId();
  const field = useRef<HTMLInputElement>(null);
  const working = sending || pairing?.phase === "joining";

  const join = async (digits: string) => {
    if (sending) return;
    setSending(true);
    setError(null);
    const done = await enterCode(digits);
    setSending(false);
    if (done.ok) return;
    // the code is spent on both devices: the other shows a new one
    setError(done.error);
    setCode("");
    requestAnimationFrame(() => field.current?.focus());
  };

  return (
    <div className="py-3" data-testid="devices-join" data-phase={working ? "joining" : "code"}>
      {mailboxFailed && (
        <p role="alert" className="mb-2 text-sm" data-testid="devices-join-mailbox-failed">
          {t("devices.joining.mailbox")}
        </p>
      )}
      <p id={label} className="text-sm font-medium">
        {t("devices.join.label")}
      </p>
      <p id={hint} className="mt-0.5 text-xs text-muted-foreground">
        {/* no other device shows it yet: where to make one show it */}
        {codeShowing ? t("devices.join.hint") : `${t("devices.join.hint")} ${t("devices.join.hintNoMailbox")}`}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Input
          ref={field}
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-labelledby={label}
          aria-describedby={error ? `${hint} ${errorId}` : hint}
          aria-invalid={error ? true : undefined}
          disabled={working}
          // the field's own wash (plan 118): on the card in dark, `bg-input/30` all but disappeared (the staging run)
          className="h-7 w-28 tabular-nums"
          value={code}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "").slice(0, PAIR_CODE_DIGITS);
            setCode(digits);
            if (digits.length === PAIR_CODE_DIGITS) void join(digits);
          }}
          data-testid="devices-join-code"
        />
        {working && (
          <span role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner aria-hidden className="size-3.5" />
            {t("devices.joining")}
          </span>
        )}
      </div>
      {error && (
        <p id={errorId} role="alert" className="mt-2 text-xs text-destructive-ink" data-testid="devices-join-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** "Are you sure?" with something to read or choose under it; Cancel is the default */
function Confirm({ open, onOpenChange, title, body, confirm, onConfirm, testId, children }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; body: string; confirm: string; onConfirm: () => void; testId: string; children?: React.ReactNode }) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent data-testid={testId} initialFocus={cancel}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancel}>{t("common.cancel")}</AlertDialogCancel>
          <Button
            variant="destructive"
            data-testid={`${testId}-confirm`}
            onClick={() => {
              onOpenChange(false);
              onConfirm();
            }}
          >
            {confirm}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Remove another device (§4.4); "It was lost or stolen" also changes the key (chosen already from Not you?, §4.7 item 7) */
function RemoveConfirm({ asked, onClose, onConfirm }: { asked: { device: DeviceView; lost: boolean } | null; onClose: () => void; onConfirm: (device: DeviceView, lostOrStolen: boolean) => void }) {
  const [lost, setLost] = useState(false);
  const hint = useId();
  // the device stays named while the dialog closes
  const [shown, setShown] = useState(asked);
  if (asked && asked !== shown) {
    setShown(asked);
    setLost(asked.lost);
  }
  const name = shown ? nameOf(shown.device) : "";
  return (
    <Confirm
      open={asked !== null}
      onOpenChange={(open) => !open && onClose()}
      testId="devices-remove-confirm"
      title={t("devices.remove.title", { device: name })}
      body={t("devices.remove.body")}
      confirm={t("devices.remove")}
      onConfirm={() => shown && onConfirm(shown.device, lost)}
    >
      <label className="flex items-start gap-2.5">
        <Checkbox className="mt-0.5" checked={lost} onCheckedChange={(on) => setLost(on === true)} aria-describedby={hint} data-testid="devices-remove-lost" />
        <span className="min-w-0">
          <span className="block text-sm font-medium">{t("devices.remove.lost")}</span>
          <span id={hint} className="mt-0.5 block text-xs text-muted-foreground">
            {t("devices.remove.lost.hint")}
          </span>
        </span>
      </label>
    </Confirm>
  );
}

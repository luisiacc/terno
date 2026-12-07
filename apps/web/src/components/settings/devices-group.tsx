import { DATED_MUTE_PAIRS_MAX, DATED_MUTES_MAX, FAVORITES_MAX, MAX_CUSTOM_THEMES, NOT_NEWSLETTERS_MAX, PERSON_RULES_MAX, SHOWN_SENDERS_MAX, SNIPPETS_MAX, type DevicesState, type DevicesStatus, type DeviceView, type PairingView } from "@terno/core";
import { t } from "@terno/i18n";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@terno/ui/components/alert-dialog";
import { Button } from "@terno/ui/components/button";
import { Checkbox } from "@terno/ui/components/checkbox";
import { Input } from "@terno/ui/components/input";
import { Spinner } from "@terno/ui/components/spinner";
import { Switch } from "@terno/ui/components/switch";
import { useEffect, useId, useRef, useState } from "react";
import {
  addDevice,
  cancelPairing,
  joinDevices,
  listDevicesNow,
  readDevices,
  removeDevice,
  restoreOwnSettings,
  sendStepUpCode,
  setDevicesSwitch,
  signOutOtherDevices,
  startOver,
  verifyStepUpCode,
  type DevicesOutcome,
} from "~/lib/devices";
import { calendarDay, dayDate } from "~/lib/format";
import { snack } from "~/lib/snack";
import { useApp } from "~/state/app";
import { ProConfirm, type CodeVia } from "../pro-confirm";
import { SettingsGroup, SettingsNote, SettingsRow } from "./parts";

/**
 * Plan 320 §3.5, §4.3–4.4, §12 (plan 348 §3, §6): Settings → My Account → Devices. Under Pro (and once Pro ended, to
 * say syncing stopped); nothing shows without a Terno account or Pro, where Pro's card above says what to do. The
 * backend holds every step: this draws its state and asks it to act, a code to the Terno account first when it asks.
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

/** "482 913": the code as it's read out and typed */
const grouped = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;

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
  const [joining, setJoining] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<DeviceView | null>(null);
  const [startingOver, setStartingOver] = useState(false);
  /** Add a device found the account already set up elsewhere: Start over is offered here too */
  const [offerStartOver, setOfferStartOver] = useState(false);
  /** where focus goes once what held it is gone (a panel's Cancel or Done, a form closed): the button that opened it */
  const [refocus, setRefocus] = useState(false);
  useEffect(() => {
    if (!refocus) return;
    setRefocus(false);
    const group = document.querySelector('[data-testid="devices-group"]');
    (group?.querySelector<HTMLElement>('[data-testid="devices-add"]') ?? group?.querySelector<HTMLElement>('[data-testid="devices-add-this"]'))?.focus();
  }, [refocus]);

  const { status, pairing } = state;
  const opener = pairing?.role === "opener" ? pairing : null;
  const joinOpen = joining || pairing?.role === "joiner";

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

  const add = () => void act("add", addDevice);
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
  const openJoin = () => {
    setError(null);
    setJoining(true);
  };
  const closeJoin = () => {
    setJoining(false);
    if (pairing?.role === "joiner") void cancelPairing().then(() => setRefocus(true));
    else setRefocus(true);
  };
  const endPairing = () => void cancelPairing().then(() => setRefocus(true));
  const signOutOthers = async () => {
    setBusy("signOutOthers");
    setError(null);
    const done = await signOutOtherDevices();
    setBusy(null);
    if (done.ok) {
      snack(t("devices.signedOutOthers", { count: done.ended }));
      void cancelPairing();
    } else if (done.stepUp) setStepUp(() => signOutOthers);
    else setError(done.error);
  };

  const errorLine = error && (
    <p role="alert" className="py-2.5 text-xs text-destructive-ink" data-testid="devices-error">
      {error}
    </p>
  );

  /** what the person is in the middle of, in place of the rows that lead to it */
  const action = stepUp ? (
    <div data-testid="devices-step-up">
      <ProConfirm reason="stepUp" email={state.account ?? ""} via={via} onCancel={() => setStepUp(null)} />
    </div>
  ) : joinOpen ? (
    <JoinPanel pairing={pairing?.role === "joiner" ? pairing : null} onClose={closeJoin} />
  ) : opener ? (
    <OpenerPanel pairing={opener} busy={busy} onEnd={endPairing} onAgain={add} onSignOutOthers={() => void signOutOthers()} />
  ) : null;

  const footer = t("devices.footer");
  const stopped = status === "lapsed" || status === "gone";

  return (
    <>
      <SettingsGroup find="myAccount.devices" title={t("devices.title")} testId="devices-group" footer={footer}>
        {stopped && <SettingsNote testId="devices-stopped">{t("devices.stopped")}</SettingsNote>}

        {status === "off" &&
          (action ?? (
            <div className="flex min-h-11 items-center gap-4 py-2.5" data-testid="devices-off">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{t("devices.off.title")}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{t("devices.off.hint")}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button variant="outline" size="sm" onClick={openJoin} data-testid="devices-add-this">
                  {t("devices.addThis")}
                </Button>
                <Button variant="outline" size="sm" loading={busy === "add"} onClick={add} data-testid="devices-add">
                  {t("devices.add")}
                </Button>
              </div>
            </div>
          ))}

        {(status === "setUpElsewhere" || status === "removed") &&
          (action ?? (
            <div className="flex min-h-11 items-center gap-4 py-2.5" data-testid="devices-stopped-here" data-status={status}>
              <p className="min-w-0 flex-1 text-sm">{t(status === "removed" ? "devices.removed" : "devices.setUpElsewhere")}</p>
              <Button variant="outline" size="sm" onClick={openJoin} data-testid="devices-add-this">
                {t("devices.addThis")}
              </Button>
            </div>
          ))}

        {member && (
          <>
            <DeviceList state={state} onRemove={setRemoving} />
            {status === "paired" &&
              (action ?? (
                <div className="flex min-h-11 items-center gap-4 py-2.5">
                  <p className="min-w-0 flex-1 text-xs text-muted-foreground">{t("devices.add.hint")}</p>
                  <Button variant="outline" size="sm" loading={busy === "add"} onClick={add} data-testid="devices-add">
                    {t("devices.add")}
                  </Button>
                </div>
              ))}
            {/* Pro ended here: removing a lost device and Start over still work (security), the step-up in place */}
            {status === "lapsed" && action}
          </>
        )}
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

        {(member || status === "setUpElsewhere" || status === "removed" || (status === "off" && offerStartOver)) && !action && (
          <div className="flex min-h-11 items-center gap-4 py-2.5">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">{t("devices.startOver.hint")}</p>
            <Button variant="link-secondary" size="sm" className="text-xs" loading={busy === "startOver"} onClick={beginStartOver} data-testid="devices-start-over">
              {t("devices.startOver")}
            </Button>
          </div>
        )}
      </SettingsGroup>

      <RemoveConfirm
        device={removing}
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

/** "This Mac" first, then the others with when each was added and last seen, each with Remove */
function DeviceList({ state, onRemove }: { state: DevicesState; onRemove: (device: DeviceView) => void }) {
  const listed = ordered(state.devices);
  // the server's list not read yet (or unreachable): this Mac still shows
  const rows: DeviceView[] = listed.some((d) => d.self) ? listed : [{ installId: state.self.installId, name: state.self.name, addedAt: 0, seenAt: null, self: true }, ...listed];
  return rows.map((d, i) => {
    const name = nameOf(d);
    const hint = d.self ? [state.self.name || null, d.addedAt ? t("devices.addedOn", { date: dayDate(d.addedAt) }) : null] : [t("devices.addedOn", { date: dayDate(d.addedAt) }), seenLine(d.seenAt)];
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

/** Add a device, on this Mac: the code to type on the other one, then each step, then Added or why not (§4.3) */
function OpenerPanel({ pairing, busy, onEnd, onAgain, onSignOutOthers }: { pairing: PairingView; busy: string | null; onEnd: () => void; onAgain: () => void; onSignOutOthers: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  // the code replaced the button that asked for it: focus goes with it (no ring: not a Tab)
  useEffect(() => panel.current?.focus(), []);
  const { phase } = pairing;
  let body: React.ReactNode;
  if (phase === "showing" && pairing.code) {
    const code = grouped(pairing.code);
    body = (
      <div className="flex items-start gap-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-2xl font-semibold tracking-display tabular" aria-label={t("devices.code.label", { code })} data-testid="devices-code">
            {code}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{t("devices.code.howTo", { code })}</p>
          <p className="mt-1.5 text-xs text-muted-foreground" data-testid="devices-code-warning">
            {t("devices.code.warning")}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onEnd} data-testid="devices-pairing-cancel">
          {t("common.cancel")}
        </Button>
      </div>
    );
  } else if (phase === "added") {
    body = (
      <div className="flex min-h-11 items-center gap-4 py-2.5">
        <p role="status" className="min-w-0 flex-1 text-sm">
          {pairing.added ? t("devices.added", { device: pairing.added }) : t("devices.added", { device: t("devices.otherDevice") })}
        </p>
        <Button variant="outline" size="sm" onClick={onEnd} data-testid="devices-pairing-done">
          {t("devices.done")}
        </Button>
      </div>
    );
  } else if (phase === "failed") {
    const failure = pairing.failure;
    const line =
      failure === "mismatch"
        ? t("errors.devices.mismatch")
        : failure === "tryFailed"
          ? t("errors.devices.tryFailed")
          : failure === "busy"
            ? t("errors.devices.busy")
            : failure === "unreachable"
              ? t("errors.cloud.unreachable")
              : failure === "tooLarge"
                ? t("errors.devices.tooLarge")
                : t("devices.code.expired");
    body = (
      <div className="py-3">
        <p role="alert" className="text-xs text-destructive-ink" data-testid="devices-pairing-failed" data-failure={failure ?? undefined}>
          {line}
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {failure === "tryFailed" ? (
            <Button variant="outline" size="sm" loading={busy === "signOutOthers"} onClick={onSignOutOthers} data-testid="devices-sign-out-others">
              {t("devices.signOutOthers")}
            </Button>
          ) : (
            failure !== "busy" && (
              <Button variant="outline" size="sm" loading={busy === "add"} onClick={onAgain} data-testid="devices-new-code">
                {t("devices.newCode")}
              </Button>
            )
          )}
          <Button variant="link-secondary" size="sm" className="text-xs" onClick={onEnd} data-testid="devices-pairing-done">
            {t("devices.done")}
          </Button>
        </div>
      </div>
    );
  } else {
    // entering, adding, waiting (a minute at most for the new device's own record; Devices opening looks again)
    body = (
      <div className="flex min-h-11 items-center gap-4 py-2.5">
        <p role="status" className="min-w-0 flex-1 text-sm">
          {t(phase === "entering" ? "devices.entering" : "devices.adding")}
        </p>
        {/* at the end, so the line keeps its neighbours' content edge */}
        <Spinner className="size-3.5 text-muted-foreground" />
        {phase === "entering" && (
          <Button variant="outline" size="sm" onClick={onEnd} data-testid="devices-pairing-cancel">
            {t("common.cancel")}
          </Button>
        )}
        {phase === "waiting" && (
          <Button variant="link-secondary" size="sm" className="text-xs" onClick={onEnd} data-testid="devices-pairing-done">
            {t("devices.done")}
          </Button>
        )}
      </div>
    );
  }
  return (
    <div ref={panel} tabIndex={-1} className="outline-none" data-testid="devices-pairing" data-phase={phase}>
      {body}
    </div>
  );
}

/** Add this device: the code shown on the other one, one field, sent as the sixth digit is typed (§4.3) */
function JoinPanel({ pairing, onClose }: { pairing: PairingView | null; onClose: () => void }) {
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
    const done = await joinDevices(digits);
    setSending(false);
    if (done.ok) return;
    // the code is spent on both devices: the other shows a new one
    setError(done.error);
    setCode("");
    requestAnimationFrame(() => field.current?.focus());
  };

  if (pairing?.phase === "added")
    return (
      <div className="flex min-h-11 items-center gap-4 py-2.5" data-testid="devices-join" data-phase="added">
        <p role="status" className="min-w-0 flex-1 text-sm">
          {t("devices.addedThis")}
        </p>
        <Button variant="outline" size="sm" autoFocus onClick={onClose} data-testid="devices-join-done">
          {t("devices.done")}
        </Button>
      </div>
    );

  return (
    <div className="py-3" data-testid="devices-join" data-phase={working ? "joining" : "code"}>
      <p id={label} className="text-sm font-medium">
        {t("devices.join.label")}
      </p>
      <p id={hint} className="mt-0.5 text-xs text-muted-foreground">
        {t("devices.join.hint")}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Input
          ref={field}
          // the code is the next thing to do: typed or pasted straight in
          autoFocus
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-labelledby={label}
          aria-describedby={error ? `${hint} ${errorId}` : hint}
          aria-invalid={error ? true : undefined}
          disabled={working}
          className="h-7 w-28 bg-background tabular-nums dark:bg-input/30"
          value={code}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
            setCode(digits);
            if (digits.length === 6) void join(digits);
          }}
          data-testid="devices-join-code"
        />
        {working && (
          <span role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner className="size-3.5" />
            {t("devices.joining")}
          </span>
        )}
        <Button variant="link-secondary" size="sm" className="text-xs" onClick={onClose} data-testid="devices-join-cancel">
          {t("common.cancel")}
        </Button>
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

/** Remove another device (§4.4); "It was lost or stolen" also changes the key */
function RemoveConfirm({ device, onClose, onConfirm }: { device: DeviceView | null; onClose: () => void; onConfirm: (device: DeviceView, lostOrStolen: boolean) => void }) {
  const [lost, setLost] = useState(false);
  const hint = useId();
  // the device stays named while the dialog closes
  const [shown, setShown] = useState<DeviceView | null>(device);
  if (device && device !== shown) {
    setShown(device);
    setLost(false);
  }
  const name = shown ? nameOf(shown) : "";
  return (
    <Confirm
      open={device !== null}
      onOpenChange={(open) => !open && onClose()}
      testId="devices-remove-confirm"
      title={t("devices.remove.title", { device: name })}
      body={t("devices.remove.body")}
      confirm={t("devices.remove")}
      onConfirm={() => shown && onConfirm(shown, lost)}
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

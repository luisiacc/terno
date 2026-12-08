import { useEffect } from "react";
import type { AddedNotice, DevicesState, PairingView } from "@terno/core";
import { t } from "@terno/i18n";
import { Announcement } from "@terno/ui/components/announcement";
import { Button } from "@terno/ui/components/button";
import { Spinner } from "@terno/ui/components/spinner";
import { CircleAlert, Laptop } from "@terno/ui/icons";
import { askRemove, askReview, askSignOutOthers, cancelPairing, dismissAdded, dismissAllAdded, dismissNotice, notMe, showCodeHere, useDevicesAsk, type DevicesOutcome } from "~/lib/devices";
import { calendarDay } from "~/lib/format";
import { openSettings } from "~/lib/settings-place";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { setApp, useApp } from "~/state/app";
import { reminderTime } from "~/lib/when";

/** "4829 1305": the code as it's read out and typed */
export const groupedCode = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;

/** "today at 10:42", "yesterday at 9:05", "on Dec 6 at 4:30 PM": when a device asked to join or was added (the staging run) */
export function deviceWhen(ms: number): string {
  const time = reminderTime(ms);
  const day = calendarDay(ms);
  return "day" in day ? t(day.day === "today" ? "devices.when.today" : "devices.when.yesterday", { time }) : t("devices.when.on", { date: day.date, time });
}

/** a device as the notices name it: its own record's name, else the account's list's, else null */
const named = (state: DevicesState, installId: string, name: string | null) => name ?? state.devices.find((d) => d.installId === installId)?.name ?? null;

export interface DevicesNoticeActs {
  /** Not you? on "{device} was added": Remove's confirm with It was lost or stolen chosen */
  onNotYou: (notice: AddedNotice) => void;
  /** Sign out all other devices (after That's not me, or a failed try) */
  onSignOutOthers: () => void;
  /** Review on "N devices were added" (the main window's: Devices opens); none where the list is just below */
  onReview?: () => void;
  /** a refusal, said where the notices are */
  onError: (message: string) => void;
  signingOut?: boolean;
  /** each banner's box where it isn't above the list (its margins) */
  className?: string;
}

/**
 * Plan 320 §4.7 items 5 and 7: what another device's joining asks of this one, as banners, the same at the top of the
 * main window and of Settings → My Account → Devices: the code prompt shown by itself (a member, its window in front,
 * for a device joining with a code), "The code is showing on {device}" with Show code here, That's not me's offer to
 * sign out every other device, a join that couldn't be confirmed (the same offer), and "{device} was added" until
 * dismissed, with Not you?; several added at once are one banner, "N devices were added", with Review (the staging run:
 * one banner each crowded the list, and same-named Macs read alike).
 */
export function DevicesNotices({ onNotYou, onSignOutOthers, onReview, onError, signingOut = false, className }: DevicesNoticeActs) {
  const state = useApp((s) => s.devices);
  const afterNotMe = useDevicesAsk((s) => s.notMe);
  const said = (done: DevicesOutcome) => {
    if (!done.ok) onError(done.error);
  };
  const opener = state.pairing?.role === "opener" ? state.pairing : null;
  const shownOn = state.codeShownOn;
  const shownName = shownOn && named(state, shownOn.installId, shownOn.name);
  return (
    <>
      {opener && <CodePrompt pairing={opener} onSaid={said} onSignOutOthers={onSignOutOthers} signingOut={signingOut} className={className} />}
      {!opener && shownOn && (
        <Announcement
          role="group"
          className={className}
          data-testid="devices-code-shown-on"
          icon={<Laptop />}
          title={shownName ? t("devices.codeShownOn", { device: shownName }) : t("devices.codeShownOn.unnamed")}
          actions={
            <Button size="xs" variant="outline" data-testid="devices-show-code-here" onClick={() => void showCodeHere().then(said)}>
              {t("devices.showCodeHere")}
            </Button>
          }
          onClose={() => void dismissNotice("codeShownOn").then(said)}
          closeLabel={t("devices.addedNotice.dismiss")}
          closeProps={{ "data-testid": "devices-code-shown-on-dismiss" }}
        />
      )}
      {afterNotMe && (
        <Announcement
          role="group"
          className={className}
          data-testid="devices-not-me"
          icon={<CircleAlert />}
          title={t("devices.notMe.done")}
          actions={
            <Button size="xs" variant="outline" loading={signingOut} data-testid="devices-sign-out-others" onClick={onSignOutOthers}>
              {t("devices.signOutOthers")}
            </Button>
          }
          onClose={() => useDevicesAsk.setState({ notMe: false })}
          closeLabel={t("devices.addedNotice.dismiss")}
        />
      )}
      {state.suspected && (
        <Announcement
          role="group"
          className={className}
          data-testid="devices-suspected"
          icon={<CircleAlert />}
          title={t("devices.suspected")}
          actions={
            <Button size="xs" variant="outline" loading={signingOut} data-testid="devices-suspected-sign-out" onClick={onSignOutOthers}>
              {t("devices.signOutOthers")}
            </Button>
          }
          onClose={() => void dismissNotice("suspected").then(said)}
          closeLabel={t("devices.addedNotice.dismiss")}
          closeProps={{ "data-testid": "devices-suspected-dismiss" }}
        />
      )}
      {state.added.length > 1 && (
        <Announcement
          role="group"
          className={className}
          data-testid="devices-added-many"
          icon={<Laptop />}
          title={t("devices.addedMany", { count: state.added.length })}
          description={onReview ? undefined : t("devices.addedMany.below")}
          actions={
            onReview && (
              <Button size="xs" variant="outline" data-testid="devices-added-review" onClick={onReview}>
                {t("devices.addedMany.review")}
              </Button>
            )
          }
          onClose={() => void dismissAllAdded(state.added.map((a) => a.installId)).then(said)}
          closeLabel={t("devices.addedNotice.dismiss")}
          closeProps={{ "data-testid": "devices-added-dismiss" }}
        />
      )}
      {state.added.length === 1 &&
        state.added.map((notice) => {
          const name = named(state, notice.installId, notice.name);
          const when = deviceWhen(notice.at);
          return (
            <Announcement
              key={notice.installId}
              role="group"
              className={className}
              data-testid="devices-added"
              data-install={notice.installId}
              icon={<Laptop />}
              title={name ? t("devices.addedNotice", { device: name, when }) : t("devices.addedNotice.unnamed", { when })}
              actions={
                <Button size="xs" variant="outline" data-testid="devices-added-not-you" onClick={() => onNotYou(notice)}>
                  {t("devices.addedNotice.notYou")}
                </Button>
              }
              onClose={() => void dismissAdded(notice.installId).then(said)}
              closeLabel={t("devices.addedNotice.dismiss")}
              closeProps={{ "data-testid": "devices-added-dismiss" }}
            />
          );
        })}
    </>
  );
}

/**
 * §4.7 item 5, on a member: the code a device joining with a code types, shown by itself, then each step of the
 * pairing (§4.3) until Added or why not. Cancel ends this Mac's side; That's not me ends the join.
 */
function CodePrompt({ pairing, onSaid, onSignOutOthers, signingOut, className }: { pairing: PairingView; onSaid: (done: DevicesOutcome) => void; onSignOutOthers: () => void; signingOut: boolean; className: string | undefined }) {
  const end = () => void cancelPairing().then(onSaid);
  const { phase } = pairing;
  const common = { role: "group", className, "data-testid": "devices-pairing", "data-phase": phase } as const;
  if (phase === "showing" && pairing.code) {
    const code = groupedCode(pairing.code);
    return (
      <Announcement
        {...common}
        icon={<Laptop />}
        // the code once, in large type below; when that device asked tells one join from another (the staging run)
        title={pairing.asked !== undefined ? t(pairing.signIn ? "devices.code.signIn" : "devices.code.asked", { when: deviceWhen(pairing.asked) }) : t("devices.code.howTo")}
        description={
          <>
            <span className="mt-1 block text-2xl font-semibold tracking-display text-foreground tabular" data-testid="devices-code">
              {code}
            </span>
            <span className="mt-1 block" data-testid="devices-code-warning">
              {t("devices.code.warning")}
            </span>
          </>
        }
        actions={
          <>
            <Button size="xs" variant="outline" data-testid="devices-pairing-cancel" onClick={end}>
              {t("common.cancel")}
            </Button>
            <Button size="xs" variant="ghost" data-testid="devices-not-me-button" onClick={() => void notMe().then(onSaid)}>
              {t("devices.notMe")}
            </Button>
          </>
        }
      />
    );
  }
  if (phase === "added")
    return (
      <Announcement
        {...common}
        icon={<Laptop />}
        title={<span role="status">{t("devices.added", { device: pairing.added ?? t("devices.otherDevice") })}</span>}
        actions={
          <Button size="xs" variant="outline" data-testid="devices-pairing-done" onClick={end}>
            {t("devices.done")}
          </Button>
        }
      />
    );
  if (phase === "failed") {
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
    return (
      <Announcement
        {...common}
        icon={<CircleAlert />}
        title={
          <span role="alert" data-testid="devices-pairing-failed" data-failure={failure ?? undefined}>
            {line}
          </span>
        }
        actions={
          <>
            {failure === "tryFailed" && (
              <Button size="xs" variant="outline" loading={signingOut} data-testid="devices-sign-out-others" onClick={onSignOutOthers}>
                {t("devices.signOutOthers")}
              </Button>
            )}
            <Button size="xs" variant={failure === "tryFailed" ? "ghost" : "outline"} data-testid="devices-pairing-done" onClick={end}>
              {t("devices.done")}
            </Button>
          </>
        }
      />
    );
  }
  // entering, adding, waiting (a minute at most for the new device's own record; Devices opening looks again)
  return (
    <Announcement
      {...common}
      icon={<Spinner aria-hidden className="size-3.5" />}
      title={<span role="status">{t(phase === "entering" ? "devices.entering" : "devices.adding")}</span>}
      actions={
        phase === "entering" ? (
          <Button size="xs" variant="outline" data-testid="devices-pairing-cancel" onClick={end}>
            {t("common.cancel")}
          </Button>
        ) : phase === "waiting" ? (
          <Button size="xs" variant="outline" data-testid="devices-pairing-done" onClick={end}>
            {t("devices.done")}
          </Button>
        ) : undefined
      }
    />
  );
}

/** this Mac's own join needs the person (a code to type, a code to the account first, or why it stopped) */
const joinNeedsYou = (state: DevicesState) => {
  const j = state.joining;
  return !!j && (j.phase === "code" || j.phase === "stepUp" || j.phase === "failed") && state.pairing?.role !== "joiner";
};

/**
 * The main window's: above the list, with what may need a code to the Terno account first (Remove, Sign out all other
 * devices) handed to Settings → My Account → Devices, where that code is asked; and this Mac's own join, when it needs
 * the person, as a line that opens Devices (the code review, G12).
 */
export function MainDevicesNotices() {
  // a window opening after the backend last published hears the notices without asking the server (no request)
  useEffect(() => {
    void client.call("devices.current", {}).then((devices) => setApp({ devices }), () => {});
  }, []);
  const shown = useApp((s) => s.devices.added.length > 0 || s.devices.pairing?.role === "opener" || s.devices.codeShownOn !== null || s.devices.suspected);
  const ownJoin = useApp((s) => joinNeedsYou(s.devices));
  const afterNotMe = useDevicesAsk((s) => s.notMe);
  if (!shown && !afterNotMe && !ownJoin) return null;
  return (
    <>
      {ownJoin && (
        <Announcement
          role="group"
          data-testid="devices-joining-banner"
          icon={<Laptop />}
          title={t("devices.joining.needsYou")}
          actions={
            <Button size="xs" variant="outline" data-testid="devices-joining-open" onClick={() => openSettings("account")}>
              {t("devices.joining.open")}
            </Button>
          }
        />
      )}
      <DevicesNotices onNotYou={(notice) => askRemove(notice.installId)} onSignOutOthers={askSignOutOthers} onReview={askReview} onError={(message) => snack.error(message)} />
    </>
  );
}

import { sendLaterTomorrow } from "@terno/core";
import type { ScheduledInfo } from "@terno/core/rpc";
import { getLocale, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Shortcut } from "@terno/ui/components/shortcut";
import { cn } from "@terno/ui/lib/utils";
import { Switch } from "@terno/ui/components/switch";
import { CalendarClock, PenLine, Reply, Send, Sunrise } from "@terno/ui/icons";
import { useId, useRef, useState, type RefObject } from "react";
import type { AskedSendAt } from "~/lib/send-at-asked";
import { useSendTap } from "~/lib/sounds";
import { setUnlessReply, useUnlessReply } from "~/lib/send-later";
import { reminderWhen } from "~/lib/when";
import { dayText, useWhen, WhenFields } from "./when-fields";

/** a choice's row: a menu's, lit in the menu's highlight on hover and focus (the picker remaps the accent) */
const CHOICE = "flex h-8 w-full items-center gap-3 rounded-md px-2 text-left text-sm outline-none hover:bg-accent/50 hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground [&>svg]:size-[1.15em] [&>svg]:shrink-0 [&>svg]:text-muted-foreground hover:*:[svg]:text-accent-foreground focus:*:[svg]:text-accent-foreground";

/**
 * Plan 435: "Don't send if they reply" and its switch. The whole row is the switch's label: a click anywhere on it turns
 * it, as a menu's checkbox item would. The keyboard's place on it shows as on the times (their focus: highlight),
 * arrowed or tabbed, in every style. Under it, one muted line says what happens if they do (rating round 2), which
 * also describes the switch. The composer's picker (the remembered choice, taken with the time) and a scheduled reply's
 * own (that send's condition, turned in place: the owner's pick B1). First in both, set off from the times by a
 * hairline: picking a time schedules at once, so the switch is set first (rating round 2).
 */
function UnlessReplyRow({ checked, onCheckedChange }: { checked: boolean; onCheckedChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <>
      <label className={cn(CHOICE, "cursor-default has-focus:bg-accent has-focus:text-accent-foreground has-focus:*:[svg]:text-accent-foreground")} data-testid="send-later-unless-reply-row">
        <Reply aria-hidden />
        <span id={id} className="min-w-0 flex-1 truncate">{t("sendLater.unlessReply")}</span>
        <Switch size="sm" data-send-later-choice data-testid="send-later-unless-reply-switch" aria-labelledby={id} aria-describedby={`${id}-hint`} checked={checked} onCheckedChange={(on) => onCheckedChange(on)} />
      </label>
      {/* on the row's words (its padding, the glyph and the gap) */}
      <p id={`${id}-hint`} className="pr-2 pb-1 pl-9 text-xs text-muted-foreground" data-testid="send-later-unless-reply-hint">
        {t("sendLater.unlessReplyHint")}
      </p>
      <div className="my-1 h-(--hairline-w) bg-hairline" aria-hidden />
    </>
  );
}

const timeOf = (ms: number) => new Intl.DateTimeFormat(getLocale() === "en" ? "en-US" : getLocale(), getLocale() === "en" ? { hour: "numeric", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" }).format(ms);

/**
 * Plan 94's picker: Send now, Tomorrow at 8:00, or a date and time of your
 * own (plan 87's fields), with the line that says the send leaves from this
 * device. For a scheduled one (the strip's, the reader's) it says when it
 * goes, why the last try didn't, and offers Edit message. Not a form: it is
 * portaled out of a composer whose submit would send at once. ↑/↓ move
 * through the choices; `done` closes whatever holds it. For a reply (`reply`,
 * plan 435) one more: Don't send if they reply, remembered on this device and
 * taken with the time picked (`onPick`'s second argument). For a scheduled
 * reply (`onUnlessReply`, the owner's pick B1) the same row turns that send's
 * own condition, in place: the menu stays open and its header follows.
 * `start`: where focus goes as it opens (its popover's `initialFocus`). The
 * composer's: Send now, as before. A scheduled one's: the menu itself, with
 * no row lit until an arrow or Tab, so a Return never sends a reply that was
 * held on purpose (rating round 2).
 */
export function SendLaterPicker({ current, asked, onPick, onEdit, onUnlessReply, sendKeys, reply, done, start }: { current?: ScheduledInfo; asked?: AskedSendAt; onPick: (at: number | "now", opts: { unlessReply: boolean }) => void; onEdit?: () => void; onUnlessReply?: (on: boolean) => void; sendKeys?: string; reply?: boolean; done: () => void; start?: RefObject<HTMLElement | null> }) {
  const nowTap = useSendTap("click");
  const tomorrow = sendLaterTomorrow(new Date());
  const [picking, setPicking] = useState(false);
  const when = useWhen(current?.sendAt && current.sendAt > Date.now() ? current.sendAt : tomorrow);
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const nowRef = useRef<HTMLButtonElement>(null);
  const pastId = useId();
  const unlessOn = useUnlessReply((s) => s.on);
  const unlessReply = reply === true && unlessOn;
  // the moment can pass while the picker stays open: Schedule looks at the clock again (and shows why it refused)
  const [, recheck] = useState(0);

  const pick = (at: number | "now") => {
    done();
    onPick(at, { unlessReply });
  };
  // plan 446: the time the user's sentence asked for, while it's still ahead (looked at again on the press)
  const askedAt = asked !== undefined && asked.at > Date.now() ? asked.at : null;
  // only a time the words named exactly is what the send keys do; a guess is a row to press (Codex review)
  const keysAsked = askedAt !== null && asked!.exact;
  const scheduleAsked = () => {
    if (askedAt === null || askedAt <= Date.now()) recheck((n) => n + 1);
    else pick(askedAt);
  };
  const schedule = () => {
    if (!when.ready) return;
    if (when.chosen <= Date.now()) recheck((n) => n + 1);
    else pick(when.chosen);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    // nothing lit (a scheduled menu opens on itself): Return and Space do nothing, and never reach the app's shortcuts
    // behind the menu (Return there opened the next conversation)
    if ((e.key === "Enter" || e.key === " ") && e.target === rootRef.current) return e.preventDefault();
    // the send keys do what the row they're shown on does, wherever focus is: beside an asked time, that time, never
    // the focused Send now's own Return (Codex review)
    if (sendKeys && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      return keysAsked ? scheduleAsked() : pick("now");
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-send-later-choice]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    // from the menu itself (a scheduled one opens there): ↓ the first choice, ↑ the last
    if (i === -1 && document.activeElement !== rootRef.current) return;
    e.preventDefault();
    items[i === -1 ? (e.key === "ArrowDown" ? 0 : items.length - 1) : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };

  const choice = CHOICE;
  return (
    // its rows are a menu's: lit in the menu's highlight as a menu panel's are (MENU_PANEL), never the accent, which is
    // the popover itself in some palettes (Gruvbox's and Catppuccin's darks; Codex's code review)
    <div
      ref={(el) => {
        rootRef.current = el;
        if (start) start.current = current ? el : nowRef.current;
      }}
      tabIndex={-1}
      className="flex flex-col gap-2 outline-none [--accent:var(--menu-highlight)] [--accent-foreground:var(--foreground)]"
      data-testid="send-later-picker"
      onKeyDown={onKeyDown}
    >
      {current && (
        <div className="flex flex-col gap-0.5 px-2 pt-1">
          <p className="text-xs text-muted-foreground" data-testid="send-later-current">
            {t(current.unlessReply ? "sendLater.currentUnlessReply" : "sendLater.current", { when: reminderWhen(current.sendAt) })}
          </p>
          {current.error && (
            <p className="text-xs text-destructive-ink" data-testid="send-later-error">
              {t("sendLater.retrying", { error: current.error, when: reminderWhen(current.retryAt ?? current.sendAt) })}
            </p>
          )}
          {current.unsure && (
            <p className="text-xs text-destructive-ink" data-testid="send-later-unsure">
              {t("sendLater.unsure")}
            </p>
          )}
          {current.cancelling && (
            <p className="text-xs text-muted-foreground" data-testid="send-later-cancelling">
              {t("sendLater.cancelling")}
            </p>
          )}
          {current.unlessReply && current.checking && (
            <p className="text-xs text-muted-foreground" data-testid="send-later-checking">
              {t("sendLater.checking")}
            </p>
          )}
          {current.here && (
            <p className="text-xs text-muted-foreground" data-testid="send-later-here">
              {t("sendLater.here")}
            </p>
          )}
        </div>
      )}
      <div ref={listRef} className="flex flex-col gap-px" role="group" aria-label={t("sendLater.title")}>
        {reply && <UnlessReplyRow checked={unlessOn} onCheckedChange={setUnlessReply} />}
        {current && onUnlessReply && <UnlessReplyRow checked={!!current.unlessReply} onCheckedChange={onUnlessReply} />}
        {askedAt !== null && (
          <button type="button" data-send-later-choice data-testid="send-later-asked" className={choice} onClick={scheduleAsked}>
            <CalendarClock aria-hidden />
            <span className="min-w-0 flex-1 truncate">{t("sendLater.asked", { when: reminderWhen(askedAt) })}</span>
            {/* the composer's send keys schedule it too, while it's ahead (ask446-r04: they were said on Send now) */}
            {sendKeys && keysAsked && <Shortcut keys={sendKeys} />}
          </button>
        )}
        <button ref={nowRef} type="button" data-send-later-choice data-testid="send-later-now" data-ui-sound={nowTap} className={choice} onClick={() => pick("now")}>
          <Send aria-hidden />
          <span className="min-w-0 flex-1 truncate">{t("sendLater.now")}</span>
          {sendKeys && !keysAsked && <Shortcut keys={sendKeys} />}
        </button>
        <button type="button" data-send-later-choice data-testid="send-later-tomorrow" className={choice} onClick={() => pick(tomorrow)}>
          <Sunrise aria-hidden />
          <span className="min-w-0 flex-1 truncate">{t("sendLater.tomorrow", { time: timeOf(tomorrow) })}</span>
          <span className="shrink-0 text-xs text-muted-foreground tabular">{dayText(tomorrow)}</span>
        </button>
        <button type="button" data-send-later-choice data-testid="send-later-custom" aria-expanded={picking} className={choice} onClick={() => setPicking((v) => !v)}>
          <CalendarClock aria-hidden />
          <span className="min-w-0 flex-1 truncate">{t("sendLater.custom")}</span>
        </button>
        {picking && (
          <div className="flex flex-col gap-2 pt-1 pb-1" data-testid="send-later-fields">
            <WhenFields when={when} testPrefix="send-later" describedBy={pastId} onEnter={schedule} />
            {when.past && (
              <p id={pastId} className="px-2 text-xs text-destructive-ink" data-testid="send-later-past">
                {t("remind.past")}
              </p>
            )}
            <Button type="button" size="sm" data-testid="send-later-set" disabled={when.past || !when.ready} className="self-end" onClick={schedule}>
              {t("sendLater.schedule")}
            </Button>
          </div>
        )}
        {onEdit && (
          <>
            <div className="my-1 h-(--hairline-w) bg-hairline" aria-hidden />
            <button
              type="button"
              data-send-later-choice
              data-testid="send-later-edit"
              className={choice}
              onClick={() => {
                done();
                onEdit();
              }}
            >
              <PenLine aria-hidden />
              <span className="min-w-0 flex-1 truncate">{t("sendLater.edit")}</span>
            </button>
          </>
        )}
      </div>
      <p className="hairline-t px-2 pt-2 pb-1.5 text-xs text-muted-foreground" data-testid="send-later-local">
        {t("sendLater.local")}
      </p>
    </div>
  );
}

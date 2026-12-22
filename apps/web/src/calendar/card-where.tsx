// Plan 531: where an event is, on one line of its card: its call and its place. Opened, both can be changed.
import { meetingLink, type CalendarEventDraft, type CalendarEventView } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Input } from "@terno/ui/components/input";
import { MapPin } from "@terno/ui/icons";
import { LineIcon, LineText } from "./card-line";
import { MeetingCopy, MeetingJoin, MeetingMark } from "./meeting";

/** The provider's own call comes first, then the link pasted here, then one an older event keeps in its location. */
export function whereOf(draft: Pick<CalendarEventDraft, "location" | "meetingUrl">, event: CalendarEventView | null) {
  const native = meetingLink(event?.meetLink);
  const manual = meetingLink(draft.meetingUrl);
  const place = meetingLink(draft.location);
  const legacy = !draft.meetingUrl?.trim() && !native && place?.provider ? place : null;
  const call = native ?? manual ?? legacy;
  return {
    native, manual, legacy, call,
    /** a pasted link that isn't the provider's call */
    second: native && manual && manual.href !== native.href ? manual : null,
    room: draft.location && !(place && place.href === call?.href) ? draft.location : null,
    badLink: !!draft.meetingUrl?.trim() && !manual,
  };
}
export type Where = ReturnType<typeof whereOf>;

export const whereIcon = ({ call }: Where) => call ? <MeetingMark link={call} /> : <LineIcon icon={MapPin} />;

export function WhereText({ where: { call, native, room }, simulated, whole }: { where: Where; simulated?: boolean; whole?: boolean }) {
  if (!call) return room ? <LineText whole={whole} title={room}>{room}</LineText> : <LineText empty>{t("calendar.field.addWhere")}</LineText>;
  const name = simulated && native ? t("calendar.field.meetingDemo") : call.provider ?? call.host;
  return <LineText whole={whole} title={room ?? call.host} more={room}>{name}</LineText>;
}

/** Join, and Copy while the line is open or can't be. A demo's call has neither. */
export function WhereAction({ where: { call, native, badLink }, simulated, copy }: { where: Where; simulated?: boolean; copy?: boolean }) {
  if (!call || badLink || (simulated && native)) return null;
  return <div className="flex shrink-0 items-center gap-1 pr-2">{copy && <MeetingCopy link={call} />}<MeetingJoin link={call} /></div>;
}

export function WhereFields({ where: { manual, legacy, badLink }, draft, writable, hint, set, save, done }: {
  where: Where; draft: CalendarEventDraft; writable: boolean; hint?: string | null;
  set: (patch: Partial<CalendarEventDraft>, commit?: boolean) => void; save: () => void; done: () => void;
}) {
  const keys = { onBlur: save, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); save(); done(); } } };
  const link = !!manual || badLink;
  return <div className="flex flex-col gap-1.5">
    <Input readOnly={!writable} autoFocus={!link} aria-label={t("calendar.field.location")} placeholder={t("calendar.field.location")} value={draft.location ?? ""}
      onChange={(e) => set({ location: e.target.value }, false)} {...keys} className="h-8" data-testid="calendar-location" />
    <div className="flex items-center gap-1">
      <Input readOnly={!writable} autoFocus={link} aria-label={t("calendar.link.input")} data-testid="calendar-meeting" type="url" autoComplete="off" spellCheck={false}
        aria-invalid={badLink} value={draft.meetingUrl ?? ""} placeholder={t("calendar.link.input")}
        onChange={(e) => set({ meetingUrl: e.target.value || null }, false)} {...keys} className="h-8 min-w-0 flex-1" />
      {writable && draft.meetingUrl && <CloseButton label={t("calendar.link.remove")} onClick={() => set({ meetingUrl: null })} />}
    </div>
    {writable && legacy && <Button variant="ghost" size="sm" className="-ml-2.5 self-start" onClick={() => set({ location: null, meetingUrl: legacy.href })}>{t("calendar.link.move")}</Button>}
    {badLink && <p role="alert" className="text-xs text-destructive">{t("calendar.link.invalid")}</p>}
    {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
  </div>;
}

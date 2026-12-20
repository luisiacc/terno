import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogTitle } from "@terno/ui/components/dialog";
import { useEffect } from "react";
import { spaceKey } from "~/lib/spaces";
import { useApp } from "~/state/app";
import { useMailEvent } from "./from-mail";
import { newEvent, showOpening, useCalendar, useScopedCalendars } from "./state";

type Pending = NonNullable<ReturnType<typeof useMailEvent.getState>["pending"]>;
const open = ({ title, sourceMessageId, meetingUrl, location, span }: Pending, accountId?: number, calendarId?: number) =>
  void newEvent(span && { ...span, onOpen: () => showOpening(span.startMs) }, { title, sourceMessageId, ...(meetingUrl && { meetingUrl }), ...(location && { location }) }, accountId, calendarId);
const clear = () => useMailEvent.setState({ pending: null });

export function MailDestination() {
  const pending = useMailEvent((s) => s.pending);
  const space = useApp(spaceKey);
  const ready = useCalendar((s) => s.state.enabled);
  const calendars = useScopedCalendars();
  const targets = calendars.filter((c) => c.writable);
  const own = targets.filter((c) => c.accountId === pending?.accountId);
  const direct = own.find((c) => c.primary) ?? (own.length === 1 ? own[0] : null);
  useEffect(() => {
    if (!pending || useMailEvent.getState().pending !== pending) return;
    if (pending.space !== space) return clear();
    if (!ready || !direct) return;
    clear();
    open(pending, pending.accountId);
  }, [pending, space, ready, direct]);
  useEffect(() => useApp.subscribe((s) => {
    if (s.surface !== "calendar" || !s.settings?.calendarEnabled) clear();
  }), []);
  if (!pending || !ready || direct || pending.space !== space) return null;
  return <Dialog open onOpenChange={(shown) => { if (!shown) clear(); }}>
    <DialogContent className="sm:max-w-sm" data-testid="mail-event-picker">
      <DialogTitle>{t("calendar.pickForMail")}</DialogTitle>
      <div className="flex max-h-72 flex-col gap-px overflow-y-auto">
        {!targets.length && <p className="text-sm">{t("calendar.noCalendar")}</p>}
        {targets.map((c) => <Button key={c.id} variant="ghost" className="shrink-0 justify-start" onClick={() => {
          clear();
          open(pending, undefined, c.id);
        }}><span className="truncate">{c.label}</span></Button>)}
      </div>
    </DialogContent>
  </Dialog>;
}

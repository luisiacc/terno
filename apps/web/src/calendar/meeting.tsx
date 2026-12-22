import { meetingLink } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { IconButton } from "@terno/ui/components/icon-button";
import { Copy, Link2 } from "@terno/ui/icons";
import meet from "@terno/ui/brand/meetings/google-meet.svg";
import zoom from "@terno/ui/brand/meetings/zoom.svg";
import teams from "@terno/ui/brand/meetings/microsoft-teams.svg";
import { openLink } from "~/lib/open-link";
import { snack } from "~/lib/snack";

type Link = NonNullable<ReturnType<typeof meetingLink>>;
const marks = { "Google Meet": meet, Zoom: zoom, "Microsoft Teams": teams };

export function MeetingMark({ link }: { link: Link | null }) {
  return link?.provider ? <img className="size-4 shrink-0" alt="" src={marks[link.provider]} /> : <Link2 aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

export function MeetingJoin({ link }: { link: Link }) {
  return <Button size="xs" variant="outline" title={link.host} onClick={() => openLink(link.href)} data-testid="calendar-join">{t("calendar.link.join")}</Button>;
}

export function MeetingCopy({ link }: { link: Link }) {
  return <IconButton size="icon-xs" label={t("calendar.field.copyMeeting")} onClick={async () => {
    try {
      await navigator.clipboard.writeText(link.href);
      snack.success(t("calendar.field.copiedMeeting"));
    } catch { snack.error(t("calendar.menu.copyFailed")); }
  }}><Copy aria-hidden /></IconButton>;
}

export function Meeting({ link, simulated }: { link: Link; simulated?: boolean }) {
  return <div className="flex min-h-9 items-center gap-3 text-sm">
    <MeetingMark link={link} />
    <span className="min-w-0 flex-1 truncate" title={link.host}>{simulated ? t("calendar.field.meetingDemo") : link.provider ?? link.host}</span>
    {!simulated && <div className="flex shrink-0 items-center gap-1"><MeetingJoin link={link} /><MeetingCopy link={link} /></div>}
  </div>;
}

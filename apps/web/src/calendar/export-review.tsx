import { eventDetails } from "@terno/client/calendar/format";
import type { ResultOf } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Checkbox } from "@terno/ui/components/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { Textarea } from "@terno/ui/components/textarea";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { saveBlob } from "~/lib/attachments";
import { spaceKey } from "~/lib/spaces";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";

type Target = { kind: "event"; id: number; at: number } | { kind: "calendar"; id: number; label: string; roster: boolean | "public" };
const useReview = create<{ target: Target | null }>(() => ({ target: null }));
export const reviewExport = (target: Target | null) => useReview.setState({ target });
const close = () => reviewExport(null);

export function ExportReview() {
  const space = useApp(spaceKey);
  const target = useReview((s) => s.target);
  useEffect(() => close, [space]);
  useEffect(() => target ? client.on("calendar", close) : undefined, [target]);
  return target && <Review key={target.kind + target.id} target={target} />;
}

function Review({ target }: { target: Target }) {
  const [full, setFull] = useState(false);
  const [locations, setLocations] = useState(false);
  const roster = target.kind === "calendar" && target.roster;
  const snapshot = target.kind === "event" && !full;
  return <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogContent className="max-h-[90vh] overflow-auto text-sm" data-testid="calendar-file-review">
      <DialogHeader><DialogTitle>{t("calendar.reviewFile")}</DialogTitle></DialogHeader>
      {target.kind === "event" ? <label className="flex items-center gap-2">
        <Checkbox checked={full} onCheckedChange={setFull} />{t("calendar.fullFile")}
      </label> : <p className="font-medium wrap-anywhere">{target.label}</p>}
      <p className="text-muted-foreground">{t(snapshot ? "calendar.snapshot" : roster === "public" ? "calendar.publicOnly" : roster ? "calendar.busyOnly" : "calendar.fullWarning")}</p>
      {snapshot && <label className="flex items-center gap-2">
        <Checkbox checked={locations} onCheckedChange={setLocations} />{t("calendar.withPlaces")}
      </label>}
      <FilePreview key={String(full) + locations} target={target} snapshot={snapshot} locations={locations} />
    </DialogContent>
  </Dialog>;
}

// Every change of format or fields starts a new preview and clears consent.
function FilePreview({ target, snapshot, locations }: { target: Target; snapshot: boolean; locations: boolean }) {
  const [file, setFile] = useState<ResultOf<"calendar.export">>();
  const [error, setError] = useState("");
  const [consent, confirm] = useState(false);
  useEffect(() => {
    let active = true;
    const load = target.kind === "calendar"
      ? client.call("calendar.exportCalendar", { id: target.id, roster: target.roster })
      : client.call("calendar.export", { id: target.id, schedule: snapshot ? { at: target.at, locations } : undefined });
    void load.then((result) => {
      if (!active) return;
      if (snapshot && !("schedule" in result && Array.isArray(result.schedule))) setError(t("calendar.exportFailed"));
      else setFile(result);
    },
      (e) => { if (active) setError(e instanceof Error ? e.message : t("calendar.exportFailed")); });
    return () => { active = false; };
  }, [target, snapshot, locations]);
  const roster = target.kind === "calendar" && target.roster;
  const name = roster ? (roster === "public" ? "schedule.terno.json" : "availability.terno.json") : file?.filename;
  const empty = file && !file.ics.includes("BEGIN:VEVENT");
  const requiresConsent = (empty && roster) || file?.schedule?.some((r) => r.nonpublic);
  const disabled = !file || !!(empty && !roster) || !!(requiresConsent && !consent);
  function download() {
    if (!file || !name || disabled) return;
    saveBlob(roster ? new Blob([JSON.stringify({ kind: "roster", ics: file.ics })], { type: "application/json" })
      : new Blob([file.ics], { type: "text/calendar;charset=utf-8" }), name);
    close();
  }
  return <>
    {error && <p role="alert">{error}</p>}
    {empty && !roster ? <p role="status">{t("calendar.noFileDates")}</p> : file && <>
      {requiresConsent && <label className="flex items-center gap-2"><Checkbox checked={consent} onCheckedChange={confirm} />{t(empty ? "calendar.emptyReplacement" : "calendar.allowPrivate")}</label>}
      <span className="text-xs wrap-anywhere">{name}</span>
      <Textarea readOnly aria-label={name} className="h-44 resize-none text-xs" value={file.schedule
        ? file.schedule.map((r) => (r.nonpublic ? t("calendar.nonpublic") + " · " : "") + eventDetails(r)).join("\n\n")
        : file.ics} />
    </>}
    <DialogFooter>
      <Button variant="ghost" onClick={close}>{t("common.cancel")}</Button>
      <Button disabled={disabled} onClick={download}>{t("calendar.fileDownload")}</Button>
    </DialogFooter>
  </>;
}

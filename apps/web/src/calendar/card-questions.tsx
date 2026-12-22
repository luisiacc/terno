// Plan 531 (moved from the inspector): what the event card asks before it goes on, above its lines. Each takes the focus to its first answer.
import { onlyMoved, strandedIn } from "@terno/client/calendar/editing";
import { t } from "@terno/i18n";
import { Button, GHOST_DANGER_PRESS } from "@terno/ui/components/button";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { openedByKey } from "~/lib/input-way";
import { answerScope, answerTell, cancelScope, closeEditing, discardTyped, keepEditing, resolveConflict, useEditing, useEventForm, type Editing } from "./state";

/** a question comes from just above; asked by a key it's there at once (plan 460) */
function useComing() {
  const [keyed] = useState(openedByKey);
  return keyed ? "" : "transition-[opacity,translate] duration-base ease-motion starting:-translate-y-1 starting:opacity-0";
}

function Question({ label, testId, children, ref }: { label: string; testId: string; children: ReactNode; ref?: Ref<HTMLDivElement> }) {
  const coming = useComing();
  return <div ref={ref} role="group" aria-label={label} className={cn("mx-2 mb-1.5 flex shrink-0 flex-col gap-2 rounded-md bg-muted px-3 py-2.5 text-sm", coming)} data-testid={testId}>{children}</div>;
}
function Decision({ children, ref }: { children: ReactNode; ref: Ref<HTMLDivElement> }) {
  const coming = useComing();
  return <div ref={ref} className={cn("mx-2 mb-2 flex shrink-0 flex-col gap-2 border-b border-hairline pb-2 text-sm", coming)} data-testid="calendar-draft-decision">
    <span className="font-medium">{t("calendar.saveNew")}</span>
    <div className="flex flex-wrap items-center gap-1">{children}</div>
  </div>;
}
const Answers = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap gap-2">{children}</div>;

export function CardQuestions({ editing, provider, guestsChanged, blocked, keep }: {
  editing: Editing; provider: string | null; guestsChanged: boolean;
  /** what's typed can't be saved yet */
  blocked: boolean; keep: () => void;
}) {
  const scopeAsk = useEditing((s) => s.scopeAsk);
  const deciding = useEventForm((s) => s.deciding);
  const ask = useRef<HTMLDivElement>(null);
  const decision = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!deciding) return;
    // Add event, or back to the fields when it can't be added yet: Return never discards by itself
    const [add, , back] = decision.current?.querySelectorAll("button") ?? [];
    (add?.disabled ? back : add)?.focus();
  }, [deciding]);
  useEffect(() => {
    if (scopeAsk && !(scopeAsk.action === "save" && scopeAsk.saving)) ask.current?.querySelector<HTMLButtonElement>("button")?.focus();
    if (scopeAsk?.action === "save" && useEventForm.getState().deferScope) useEventForm.setState({ deferScope: false });
  }, [scopeAsk]);
  const { draft, event } = editing;
  const saving = scopeAsk?.action === "save";
  const submitting = saving && !!scopeAsk.saving;
  const deleting = scopeAsk?.action === "delete";
  const guestChange = saving && guestsChanged;
  const seriesOnly = guestChange || (saving && draft.repeat !== undefined && JSON.stringify(draft.repeat) !== JSON.stringify(event?.repeat));
  const question = t(deleting ? "calendar.scope.deleteQuestion" : "calendar.scope.question");
  const held = submitting || (saving && blocked);
  return <>
    {deciding && !event && <Decision ref={decision}>
      <Button size="sm" disabled={blocked} onClick={keep}>{t("calendar.addEvent")}</Button>
      <Button size="sm" variant="outline" className={GHOST_DANGER_PRESS} onClick={closeEditing}>{t("calendar.discardNew")}</Button>
      <Button size="sm" variant="ghost" onClick={keepEditing}>{t("calendar.editNew")}</Button>
    </Decision>}
    {scopeAsk?.action === "tell" && <Question ref={ask} label={t("calendar.invites.tellQuestion")} testId="calendar-tell">
      <span>{t("calendar.invites.tellQuestion")}</span>
      <Answers>
        <Button size="sm" variant="outline" data-testid="calendar-tell-yes" onClick={() => void answerTell(true)}>{t("calendar.invites.tellYes")}</Button>
        <Button size="sm" variant="outline" data-testid="calendar-tell-no" onClick={() => void answerTell(false)}>{t("calendar.invites.tellNo")}</Button>
        <Button size="sm" variant="ghost" onClick={cancelScope}>{t("common.cancel")}</Button>
      </Answers>
    </Question>}
    {event?.conflict && provider && <Question label={t("calendar.conflict.text", { provider })} testId="calendar-conflict">
      <span>{t("calendar.conflict.text", { provider })}</span>
      <Answers>
        <Button size="sm" variant="outline" data-testid="calendar-conflict-mine" onClick={() => void resolveConflict(event.id, "mine")}>{t("calendar.conflict.mine")}</Button>
        <Button size="sm" variant="outline" data-testid="calendar-conflict-theirs" onClick={() => void resolveConflict(event.id, "theirs")}>{t("calendar.conflict.theirs", { provider })}</Button>
      </Answers>
    </Question>}
    {event?.deviceConflict && <Question label={t(`calendar.deviceConflict.${event.deviceConflict}`)} testId="calendar-device-conflict">
      <span>{t(`calendar.deviceConflict.${event.deviceConflict}`)}</span>
      <Answers>
        <Button size="sm" variant="outline" data-testid="calendar-device-conflict-mine" onClick={() => void resolveConflict(event.id, "mine")}>{t("calendar.deviceConflict.mine")}</Button>
        <Button size="sm" variant="outline" data-testid="calendar-device-conflict-theirs" onClick={() => void resolveConflict(event.id, "theirs")}>{t("calendar.deviceConflict.theirs")}</Button>
      </Answers>
    </Question>}
    {strandedIn(editing) && <Question label={t("calendar.stranded.text")} testId="calendar-stranded">
      <span>{t("calendar.stranded.text")}</span>
      <Answers><Button size="sm" variant="outline" data-testid="calendar-stranded-discard" onClick={discardTyped}>{t("calendar.stranded.discard")}</Button></Answers>
    </Question>}
    {(saving || deleting) && <Question ref={ask} label={question} testId="calendar-scope">
      <span className="font-medium">{guestChange ? t("calendar.refused.guestsOfAll") : seriesOnly ? t("calendar.repeat.seriesOnly") : question}</span>
      {saving && !onlyMoved(editing) && <span className="text-xs text-muted-foreground">{t("calendar.scopePending")}</span>}
      {draft.visibility === "public" && event?.visibility !== "public" && <span className="text-xs">{t("calendar.visibilityExceptions")}</span>}
      <Answers>
        {!seriesOnly && <Button size="sm" variant="outline" disabled={held} data-testid="calendar-scope-this" onClick={() => void answerScope("this")}>{t(deleting ? "calendar.scope.deleteThis" : "calendar.scope.this")}</Button>}
        {!seriesOnly && event?.canSplit && event.calendarId === draft.calendarId && <Button size="sm" variant="outline" disabled={held} data-testid="calendar-scope-future" onClick={() => void answerScope("future")}>{t(deleting ? "calendar.scope.deleteFuture" : "calendar.scope.future")}</Button>}
        <Button size="sm" variant="outline" disabled={held} data-testid="calendar-scope-all" onClick={() => void answerScope("all")}>{t(deleting ? "calendar.scope.deleteAll" : "calendar.scope.all")}</Button>
        <Button size="sm" variant="ghost" disabled={submitting} onClick={cancelScope}>{t("common.cancel")}</Button>
      </Answers>
    </Question>}
  </>;
}

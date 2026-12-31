import { t } from "@terno/i18n";
import { IconButton } from "@terno/ui/components/icon-button";
import { Spinner } from "@terno/ui/components/spinner";
import { Check, Mic, X } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useLayoutEffect, useRef } from "react";
import { controllerFor } from "~/components/composer/controller";
import { dictateInDraft, draftPlace } from "~/lib/dictate-draft";
import { dictateInField, type DictatedField } from "~/lib/dictate-field";
import { discardDictation, dropDictation, openMicrophoneSettings, stopDictation, useDictation } from "~/lib/dictation";
import { DictationWave } from "./dictation-wave";

const quiet = "text-muted-foreground hover:text-foreground [&_svg]:[--icon-line:var(--icon-line-toolbar)]";

interface DictateProps {
  place: string;
  onStart: () => void;
  onDiscard: () => void;
  /** back to the text, from a button pressed with the keyboard */
  toText: () => void;
  disabled?: boolean;
  testId: string;
  /** the microphone's */
  className?: string;
  waveClassName: string;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  before?: React.ReactNode;
  after?: React.ReactNode;
}

// the caret stays where the words go
const hold = (e: React.MouseEvent) => e.preventDefault();

/** a double-click's second half this soon after the end is still the ✓'s or ×'s */
const SAME_PRESS_MS = 500;

/**
 * Plans 587, 588: the microphone, among the row's other tools (`before`, `after`). While it listens they all give their
 * place to the sound wave, Discard and Done; hidden, not unmounted, so an open menu or bar is as it was. One marked
 * `data-urgent` (a draft that isn't saved, with its way out) stays.
 */
function Dictate({ place, onStart, onDiscard, toText, disabled, testId, className, waveClassName, onKeyDown, before, after }: DictateProps) {
  const phase = useDictation((s) => (s.place === place ? s.phase : null));
  const endedAt = useRef(-Infinity);
  useLayoutEffect(() => {
    if (phase) return () => void (endedAt.current = performance.now());
  }, [phase]);
  // Discard draft, or Ask's ×, came back under a double-click: not its press, nor its focus
  const guard = (e: React.MouseEvent) => {
    if (e.detail < 2 || performance.now() - endedAt.current > SAME_PRESS_MS) return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <>
      <span
        className={cn("contents", phase && "[&>*:not([data-urgent])]:hidden")}
        onMouseDownCapture={guard}
        onClickCapture={guard}
      >
        {before}
        <IconButton type="button" label={t("dictation.start")} disabled={disabled} onMouseDown={hold} onClick={onStart} onKeyDown={onKeyDown} data-testid={testId} className={cn(quiet, className)}>
          <Mic />
        </IconButton>
        {after}
      </span>
      {phase && <Bar phase={phase} onDiscard={onDiscard} toText={toText} testId={testId} className={waveClassName} onKeyDown={onKeyDown} />}
      <span role="status" className="sr-only">{phase === "listening" ? t("dictation.listening") : null}</span>
    </>
  );
}

/** The voice, and the two ways to end it. */
function Bar({ phase, onDiscard, toText, testId, className, onKeyDown }: Pick<DictateProps, "onDiscard" | "toText" | "testId" | "onKeyDown"> & { phase: string; className: string }) {
  const bar = useRef<HTMLSpanElement>(null);
  const back = useRef(toText);
  useLayoutEffect(() => void (back.current = toText));
  // however it ends (a button, Esc), focus that was here goes to the text
  useLayoutEffect(() => {
    const el = bar.current;
    return () => void (el?.contains(document.activeElement) && back.current());
  }, []);
  return (
    <span ref={bar} className={cn("flex items-center gap-1", className)} data-testid={`${testId}-bar`} data-phase={phase}>
      <DictationWave live={phase === "listening"} className="mx-1.5 flex-1" />
      <IconButton type="button" label={t("dictation.discard")} onMouseDown={hold} onClick={onDiscard} onKeyDown={onKeyDown} data-testid={`${testId}-discard`} className={quiet}>
        <X />
      </IconButton>
      <IconButton type="button" label={t("dictation.done")} shortcut="escape" aria-busy={phase === "finishing" || undefined} onMouseDown={hold} onClick={stopDictation} onKeyDown={onKeyDown} data-testid={`${testId}-done`} className="rounded-full bg-primary/12 text-primary hover:bg-primary/20 hover:text-primary">
        {phase === "finishing" ? <Spinner aria-hidden /> : <Check />}
      </IconButton>
    </span>
  );
}

/** A draft's tools around its microphone: everything in the row but Send, which waits for the last words itself. */
export function DictateDraft({ draftKey, disabled, before, after }: { draftKey: string; disabled?: boolean; before: React.ReactNode; after: React.ReactNode }) {
  return (
    <Dictate
      place={draftPlace(draftKey)}
      onStart={() => dictateInDraft(draftKey)}
      onDiscard={() => discardDictation(draftPlace(draftKey))}
      toText={() => controllerFor(draftKey)?.focus("keep")}
      disabled={disabled}
      testId="compose-dictate"
      waveClassName="min-w-0 flex-1"
      before={before}
      after={after}
    />
  );
}

const stop = (e: React.KeyboardEvent) => {
  // a row's keys (cmdk's) aren't this button's
  if (e.key === "Enter" || e.key === " ") e.stopPropagation();
};

export function DictateField({ disabled, className, waveClassName, after, ...field }: DictatedField & { disabled?: boolean; className?: string; waveClassName?: string; after?: React.ReactNode }) {
  const { id } = field;
  // the field goes: the words are in it already
  useEffect(() => () => dropDictation(id), [id]);
  return (
    <Dictate
      place={id}
      onStart={() => dictateInField(field)}
      onDiscard={() => discardDictation(id)}
      toText={() => field.input()?.focus({ preventScroll: true })}
      disabled={disabled}
      testId={`${id}-dictate`}
      onKeyDown={stop}
      className={className}
      waveClassName={cn("w-60 shrink-0", waveClassName)}
      after={after}
    />
  );
}

/** Why dictation in this field didn't work, under it, until it's tried again. */
export function DictateProblem({ id, className }: { id: string; className?: string }) {
  const problem = useDictation((s) => (s.problem?.place === id ? s.problem : null));
  if (!problem) return null;
  return (
    <p role="alert" className={cn("text-xs text-muted-foreground", className)} data-testid="dictate-problem">
      {problem.text}
      {problem.settings && (
        <button type="button" className="ms-1.5 rounded-sm font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring" onKeyDown={stop} onClick={openMicrophoneSettings}>
          {t("dictation.openSettings")}
        </button>
      )}
    </p>
  );
}

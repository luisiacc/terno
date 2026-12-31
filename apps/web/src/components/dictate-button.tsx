import { t } from "@terno/i18n";
import { IconButton } from "@terno/ui/components/icon-button";
import { Spinner } from "@terno/ui/components/spinner";
import { Mic } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useRef } from "react";
import { dictateInDraft, draftPlace } from "~/lib/dictate-draft";
import { dictateInField, type DictatedField } from "~/lib/dictate-field";
import { dropDictation, openMicrophoneSettings, subscribeLevel, useDictation } from "~/lib/dictation";

const quiet = "text-muted-foreground hover:text-foreground [&_svg]:[--icon-line:var(--icon-line-toolbar)]";

/** The voice behind the microphone: a disc as wide as it's loud, moved on the element itself. */
function Meter() {
  const disc = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let shown = 0;
    return subscribeLevel((level) => {
      // up at once, down gently: speech reads as one voice, not a flicker
      shown = Math.max(level, shown * 0.8);
      if (disc.current) disc.current.style.transform = `scale(${(0.6 + shown * 0.4).toFixed(3)})`;
    });
  }, []);
  return <span ref={disc} aria-hidden data-testid="dictate-meter" className="absolute inset-0 scale-60 rounded-full bg-primary/20 transition-transform duration-fast motion-reduce:transition-none" />;
}

/** Plan 587: the microphone. Pressed, it listens and shows the voice; pressed again (or Esc), it ends. */
function Dictate({ place, onPress, disabled, className, testId, ...rest }: { place: string; onPress: () => void; disabled?: boolean; className?: string; testId: string; onKeyDown?: (e: React.KeyboardEvent) => void }) {
  const phase = useDictation((s) => (s.place === place ? s.phase : null));
  const listening = phase === "listening";
  return (
    <>
      <IconButton
        type="button"
        label={t(phase ? "dictation.stop" : "dictation.start")}
        shortcut={phase ? "escape" : undefined}
        aria-pressed={phase !== null}
        aria-busy={phase === "starting" || phase === "finishing" || undefined}
        disabled={disabled}
        // the caret stays where the words will go
        onMouseDown={(e) => e.preventDefault()}
        onClick={onPress}
        data-testid={testId}
        data-phase={phase ?? "idle"}
        className={cn("relative", quiet, listening && "text-primary hover:text-primary", className)}
        {...rest}
      >
        {listening && <Meter />}
        {phase === "starting" || phase === "finishing" ? <Spinner aria-hidden /> : <Mic className="relative" />}
      </IconButton>
      <span role="status" className="sr-only">{listening ? t("dictation.listening") : null}</span>
    </>
  );
}

export function DictateDraft({ draftKey, disabled }: { draftKey: string; disabled?: boolean }) {
  return <Dictate place={draftPlace(draftKey)} onPress={() => dictateInDraft(draftKey)} disabled={disabled} testId="compose-dictate" />;
}

const stop = (e: React.KeyboardEvent) => {
  // a row's keys (cmdk's) aren't this button's
  if (e.key === "Enter" || e.key === " ") e.stopPropagation();
};

export function DictateField({ disabled, className, ...field }: DictatedField & { disabled?: boolean; className?: string }) {
  const { id } = field;
  // the field goes: the words are in it already
  useEffect(() => () => dropDictation(id), [id]);
  return <Dictate place={id} onPress={() => dictateInField(field)} disabled={disabled} testId={`${id}-dictate`} onKeyDown={stop} className={className} />;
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

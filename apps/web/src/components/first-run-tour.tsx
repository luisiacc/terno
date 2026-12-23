import type { ThemeMode } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import { sampleReply } from "@terno/client/first-run-pro-sample";
import type { SampleMailbox } from "@terno/client/first-run-sample";
import { t } from "@terno/i18n";
import type { DesignDefinition } from "@terno/ui/designs/index";
import { cn } from "@terno/ui/lib/utils";
import type { Theme } from "@terno/ui/themes/registry";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { Shown } from "~/lib/replies";
import { finishMoves, setupMove } from "~/lib/setup-motion";
import { drawnAt, pressTour, startTour, tourHint, type Tour, type TourHint, type TourPress } from "~/lib/setup-tour";
import { soundFor } from "~/lib/ui-sounds/classify";
import { playUiSound } from "~/lib/ui-sounds/player";
import { FirstRunPreview } from "./first-run-preview";

const HINT = {
  email: "firstRun.tour.email",
  line: "firstRun.tour.line",
  answer: "firstRun.tour.answer",
  written: "firstRun.tour.written",
  used: "firstRun.tour.used",
  rest: "firstRun.tour.rest",
  missedEmail: "firstRun.tour.missedEmail",
  missedLine: "firstRun.tour.missedLine",
} as const satisfies Record<TourHint, string>;

/** The answers the sample's two people can be given, and the reply each writes: what was picked, and nothing more. */
const answersOf = (sample: SampleMailbox, id: number | null) => {
  const [, maya, daniel] = sample.matters.rows;
  if (id === maya?.threadId)
    return [
      { kind: "yes", label: t("firstRun.pro.sample.maya.yes"), text: t("firstRun.tour.maya.yes") },
      { kind: "no", label: t("firstRun.pro.sample.maya.no"), text: t("firstRun.tour.maya.no") },
    ] as const;
  if (id === daniel?.threadId)
    return [
      { kind: "yes", label: t("firstRun.tour.daniel.first"), text: t("firstRun.tour.daniel.firstReply") },
      { kind: "other", label: t("firstRun.tour.daniel.second"), text: t("firstRun.tour.daniel.secondReply") },
    ] as const;
  return null;
};

function replyShown(sample: SampleMailbox, { open, reply }: Tour): Shown | null {
  const answers = answersOf(sample, open);
  if (!answers || reply === "dismissed") return null;
  const thread = sample.threads.find((x) => x.id === open)!;
  const body = reply ? answers.find((a) => a.kind === reply.kind)!.text : null;
  const row = sampleReply(thread, thread.id, { name: thread.fromName, email: thread.fromEmail }, { body, answers: body ? [] : answers.map(({ kind, label }) => ({ kind, label })) });
  return { threadId: thread.id, phase: "ready", text: body ?? "", row };
}

/** A picture and the line under it, in the space the picture had to itself; with a `lead`, both over it (a picture that rises from the window's edge, plan 541). */
function Framed({ hint, live, lead, className, children }: { hint: string; live?: boolean; lead?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("flex size-full gap-3", lead ? "flex-col-reverse" : "flex-col", className)}>
      <div className="min-h-0 flex-1">{children}</div>
      <div className="flex shrink-0 flex-wrap justify-center gap-x-1 text-center text-xs text-muted-foreground">
        {lead && <p className="font-medium text-foreground">{lead}</p>}
        <p role={live ? "status" : undefined} data-testid="first-run-hint">
          {hint}
        </p>
      </div>
    </div>
  );
}

/**
 * Plan 501: the first steps' picture, which can be tried: the sample morning as the app has it without Pro, then (`ai`)
 * through "What matters". Always in Split, the layout that shows an email beside its line. Its state is its own
 * (lib/setup-tour.ts): no store and no backend hears a press.
 *
 * Plan 543: with `arriving`, "What matters" comes from the first step's Inbox: it's shown until the picture is in its place
 * (the promise says whether it got there), then its three emails become the lines. A press or the focus ends that at once.
 */
export function SetupTour({ ai, arriving = null, lead, sample, className, ...picture }: { ai: boolean; arriving?: Promise<boolean> | null; /** said over the picture, before its hint (the first step's) */ lead?: string; design: DesignDefinition; theme: Theme; base: string; mode: ThemeMode; density: AppSettings["density"]; previewLines: AppSettings["previewLines"]; sample: SampleMailbox; ask: boolean; className?: string }) {
  const [tour, press] = useReducer((now: Tour, to: TourPress) => pressTour(now, to, sample), null, () => startTour(ai && !arriving ? "matters" : "inbox", sample));
  const now = useMemo(() => Date.now(), []);
  const scope = useRef<HTMLDivElement>(null);
  const [waiting, setWaiting] = useState(arriving !== null);
  // (arriving, the Inbox is the first step's: no replies in it yet)
  const shown = useMemo(() => (ai && !waiting ? replyShown(sample, tour) : null), [ai, waiting, sample, tour]);
  const toMatters = () => {
    setWaiting(false);
    press({ type: "view", view: "matters" });
  };
  useEffect(() => {
    if (!arriving || !waiting) return;
    let here = true;
    void arriving.then((landed) => {
      if (here) void (landed ? setupMove(scope.current, "gather", toMatters) : toMatters());
    });
    return () => void (here = false);
  }, [arriving, waiting]);
  /** Straight to its end, on its way there or once it plays. Answers whether there was anything to end. */
  const skip = () => {
    if (waiting) toMatters();
    return finishMoves(scope.current) || waiting;
  };
  /** the press that ended it is spent on that: nothing under it is pressed or focused */
  const spent = useRef(false);
  // (the step's own words from the start: they never change while the picture moves)
  const hint = waiting ? "line" : tourHint(tour, { ai, answers: answersOf(sample, tour.open) !== null });
  return (
    <Framed hint={t(HINT[hint])} live lead={lead} className={className}>
      <div
        className="size-full"
        data-testid="first-run-tour"
        onPointerDownCapture={() => void (spent.current = skip())}
        onMouseDownCapture={(e) => spent.current && e.preventDefault()}
        onFocusCapture={skip}
        onClickCapture={(e) => {
          // (a key's click, or a screen reader's, is never that press: a right press or a drag away leaves no click of its own)
          if (spent.current && e.detail > 0) e.stopPropagation();
          spent.current = false;
        }}
        // a press on what's only drawn (inert, so it lands here): said, never silence
        onClick={(e) => {
          const drawn = drawnAt(e.currentTarget, e.clientX, e.clientY, "[inert] *");
          if (drawn && !(e.target as Element).closest("button, [role=option]") && soundFor(drawn)) press({ type: "miss" });
        }}
      >
        {/* on its way it's only a picture: nothing in it to focus, scroll or read out, as it's about to go */}
        <div className="size-full" inert={waiting}>
          <FirstRunPreview {...picture} scope={scope} layout="split" sample={sample} tour={{ tour, ai: ai && !waiting, shown, now, onPress: press }} />
        </div>
      </div>
    </Framed>
  );
}

/**
 * Plan 501 (the owner: "an example where they can touch around and feel the sound when they click"): the look step's
 * picture, with click sounds on. It stays a picture (inert: the Tab key and screen readers have the choices beside it); a
 * press plays what the app would for the control drawn there, a right-click the menu's tap.
 */
export function SetupSoundTrial({ on, className, children }: { on: boolean; className?: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const at = (e: React.MouseEvent) => {
    const drawn = box.current && drawnAt(box.current, e.clientX, e.clientY);
    return drawn ? soundFor(drawn) : null;
  };
  return (
    <Framed hint={t(on ? "firstRun.tour.sounds" : "firstRun.sample.note")} className={className}>
      <div
        ref={box}
        className="size-full"
        data-testid="first-run-sound-trial"
        onPointerDown={on ? (e) => {
          const kind = e.isPrimary && e.button === 0 && !e.ctrlKey ? at(e) : null;
          if (kind) playUiSound(kind);
        } : undefined}
        onContextMenu={on ? (e) => {
          e.preventDefault();
          if (at(e)) playUiSound("menu");
        } : undefined}
      >
        {children}
      </div>
    </Framed>
  );
}

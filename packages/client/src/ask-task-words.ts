import { isFullEmail, type AskChoice, type AskChoiceOption, type AskTaskPhase, type TaskRefusal } from "@terno/core";
import { t } from "@terno/i18n";

/**
 * Plan 446's task words, as every host says them (plan 448: moved from the desktop's Ask page for the phone): a step in
 * the app's words, the user's own where it names them (never mail's); what a choice asks; what was chosen on the way;
 * and why a task wasn't done.
 */

/** a step a task went through, or what the user chose on the way (ask446-r03) */
export type AskTrailItem = { phase: AskTaskPhase; words: string | null } | { picked: string };

/** a task's trail: the last few steps (ask446-r02) */
export const STEPS_SHOWN = 6;

const STEP = { understanding: "ask.task.understanding", checkingAccount: "ask.task.checkingAccount", readingMail: "ask.task.readingMail", writing: "ask.task.writing" } as const;

export function stepText(step: { phase: AskTaskPhase; words: string | null }): string {
  if (step.phase === "lookingUp") return step.words ? t("ask.task.lookingUp", { words: step.words }) : t("ask.task.lookingUpSomeone");
  if (step.phase === "searchingMail") return step.words ? t("ask.task.searchingMail", { words: step.words }) : t("ask.task.searchingMailPlain");
  return t(STEP[step.phase]);
}

/** a trail's line: a step done (its "…" dropped), or what was chosen */
export const trailText = (d: AskTrailItem): string => ("picked" in d ? d.picked : stepText(d).replace(/…$/, ""));

/** the step an `aiAsk` event names, in the user's own words (offsets into what they typed); undefined: not a task's step */
export function stepOf(question: string, phase: AskTaskPhase | "searching" | undefined, span: { start: number; end: number } | undefined): { phase: AskTaskPhase; words: string | null } | undefined {
  if (!phase || phase === "searching") return undefined;
  return { phase, words: span ? question.slice(span.start, span.end).trim() || null : null };
}

/** What a choice asks, in one line. */
export function choiceLead(c: AskChoice): string {
  const words = c.label?.trim() ?? "";
  if (c.kind === "from") return c.to ? t("ask.task.choice.fromTo", { name: c.to.name || c.to.email }) : t("ask.task.choice.from");
  if (c.kind === "source") return t("ask.task.choice.source");
  if (!c.options.length) return t("ask.task.choice.nobody", { words });
  if (c.suggested) return t("ask.task.choice.suggested", { words });
  return words ? t("ask.task.choice.person", { words }) : t("ask.task.choice.personAny");
}

/** A choice made, in a line: what the steps after it build on (ask446-r03). */
export function pickedText(choice: AskChoice, selection: { optionId: string } | { email: string }): string | null {
  if ("email" in selection) return t("ask.task.picked.to", { who: selection.email.trim() });
  const o = choice.options.find((x) => x.id === selection.optionId);
  if (!o) return null;
  if (choice.kind === "from") return t("ask.task.picked.from", { account: o.title });
  if (choice.kind === "source") return t("ask.task.picked.source", { subject: o.title });
  return t("ask.task.picked.to", { who: o.detail && o.detail !== o.title ? `${o.title} · ${o.detail}` : o.title });
}

/**
 * The rows the typed words leave (ask446-r03): each word somewhere in a row's name, address, sender or opening words. A
 * full address where one can be typed is a row of its own (one a row already has is that row). Words that fit no row
 * ask something else (`ask`), never silently in the choice's place.
 */
export function choiceRows(choice: AskChoice, typed: string): { options: AskChoiceOption[]; address: string | null; ask: string | null } {
  const words = typed.trim().toLowerCase();
  const address = choice.allowEmail && isFullEmail(words) && !choice.options.some((o) => o.detail.toLowerCase() === words) ? typed.trim() : null;
  if (!words) return { options: choice.options, address, ask: null };
  // a whole address a row has is that row alone: "sam@work.com" never also keeps "sam@work.com.au" (Codex review)
  const exact = choice.options.filter((o) => o.detail.toLowerCase() === words);
  if (exact.length) return { options: exact, address: null, ask: null };
  const parts = words.split(/\s+/);
  const options = choice.options.filter((o) => {
    const hay = [o.title, o.detail, o.snippet ?? ""].join(" ").toLowerCase();
    return parts.every((w) => hay.includes(w));
  });
  return { options, address, ask: !address && !options.length ? typed.trim() : null };
}

/** why a task wasn't done, in words */
export const REFUSED = {
  several: "ask.task.several",
  mixed: "ask.task.mixed",
  unclear: "ask.task.unclear",
  notFound: "ask.task.notFound",
  sourceGone: "ask.task.sourceGone",
  hasReminder: "ask.task.hasReminder",
  needsTime: "ask.task.needsTime",
} as const satisfies Record<TaskRefusal, string>;

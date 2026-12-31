import { dictationNames } from "@terno/client/dictation";
import { controllerFor } from "~/components/composer/controller";
import { dictatingIn, flushDictation, settleDictation, toggleDictation } from "~/lib/dictation";
import { registerSpokenWords, useDrafts } from "~/lib/drafts";

/** Plan 587: dictation in a draft's text, at its caret. The recipients' names go along, so they're spelled right. */
export const draftPlace = (key: string): string => `draft:${key}`;

export function dictateInDraft(key: string): void {
  const body = controllerFor(key);
  if (!body) return;
  // someone writing in it: where their caret is
  if (!dictatingIn(draftPlace(key)) && !body.dom.contains(document.activeElement)) body.focus("end");
  void toggleDictation({
    id: draftPlace(key),
    names: () => dictationNames(useDrafts.getState().drafts[key]?.toText ?? ""),
    show: (words, hint) => controllerFor(key)?.heard({ words, hint }),
    commit: (phrase) => controllerFor(key)?.insertHeard(phrase),
    end: () => controllerFor(key)?.heard(null),
  });
}

registerSpokenWords({
  land: (key) => flushDictation(key === undefined ? undefined : draftPlace(key)),
  settle: (key) => (dictatingIn(draftPlace(key)) ? settleDictation(draftPlace(key)) : null),
});

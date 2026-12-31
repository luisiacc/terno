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
    commit(phrase) {
      writing = true;
      try {
        controllerFor(key)?.insertHeard(phrase);
      } finally {
        writing = false;
      }
    },
    discard: () => controllerFor(key)?.discardHeard(),
    end: () => controllerFor(key)?.heard(null),
  });
}

/** a phrase is going in: this change of the text is dictation's own */
let writing = false;

/** The last words in, and nobody changed the text while they came: what Send was pressed on. */
async function settle(key: string): Promise<boolean> {
  let edited = false;
  const off = controllerFor(key)?.subscribeDoc(() => void (edited ||= !writing));
  try {
    return (await settleDictation(draftPlace(key))) && !edited;
  } finally {
    off?.();
  }
}

registerSpokenWords({
  land: (key) => flushDictation(key === undefined ? undefined : draftPlace(key)),
  settle: (key) => (dictatingIn(draftPlace(key)) ? settle(key) : null),
});

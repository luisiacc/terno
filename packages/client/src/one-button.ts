import { BODY_GLANCE_MAX, readBody, type BodyRead } from "@terno/core";
import type { DraftFields } from "./draft-fields";

/**
 * Plan 462 §2: the phone composer's one AI button, read from the body as the desktop reads it (plan 163's rules, never a
 * model): what a tap will do, and the label that says so.
 *
 * - `oneTap`: nothing written, a reply: draft it from the conversation ("Draft reply").
 * - `write`: words about the email, a note: write the mail from them ("Write it").
 * - `fill`: their own mail with gaps marked the certain way: fill only those ("Fill in").
 * - `improve`: their own mail: a fuller one beside it, theirs untouched ("Improve").
 * - `read`: the rules can't tell (a sentence that may be a note, or spots that may be gaps): the fast model reads it at
 *   the tap and it ends as one of the above. Labelled for what it most likely is.
 *
 * An empty new message or forward has no button: there's nothing to write from.
 */
export type OneButtonAct = "oneTap" | "write" | "fill" | "improve" | "read";
export type OneButtonLabel = "draftReply" | "writeIt" | "fillIn" | "improve";

export interface OneButton {
  act: OneButtonAct;
  label: OneButtonLabel;
}

export function oneButton(d: Pick<DraftFields, "mode" | "bodyText">): OneButton | null {
  return buttonFor(d.mode, readBody(d.bodyText, { limit: BODY_GLANCE_MAX }));
}

export function buttonFor(mode: DraftFields["mode"], read: BodyRead): OneButton | null {
  switch (read.kind) {
    case "empty":
      return mode === "reply" || mode === "replyAll" ? { act: "oneTap", label: "draftReply" } : null;
    case "instruction":
      return { act: "write", label: "writeIt" };
    case "unsure":
      // a sentence or two the rules can't place: most often a note on a phone
      return { act: "read", label: "writeIt" };
    case "email":
      if (read.gaps.length) return { act: "fill", label: "fillIn" };
      return read.maybe.length ? { act: "read", label: "improve" } : { act: "improve", label: "improve" };
  }
}

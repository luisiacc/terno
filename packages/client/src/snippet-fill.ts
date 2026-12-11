import { fillText, nameParts, parseAddressList, type Account, type Snippet, type SnippetValues } from "@terno/core";
import type { DraftFields } from "./draft-fields";

/**
 * Plan 93: what a snippet's variables take, and (plan 382) a snippet into a plain-text draft, as the phone's composer
 * writes one. The desktop puts its text in through its editor; both fill the same values.
 */

/** The values a snippet's variables take: the first To recipient's, and the sending account's own. */
export function snippetValues(toText: string, account: Pick<Account, "senderName" | "displayName"> | undefined): SnippetValues {
  const first = parseAddressList(toText)[0];
  const them = nameParts(first?.name);
  const me = nameParts(account?.senderName || account?.displayName);
  return {
    first_name: them?.first,
    last_name: them?.last,
    full_name: them?.full,
    email: first?.email,
    my_first_name: me?.first,
    my_name: me?.full,
  };
}

type Field = "toText" | "ccText" | "bccText";
const FIELDS: readonly [Field, keyof SnippetRecipients, "to" | "cc" | "bcc"][] = [
  ["toText", "to", "to"],
  ["ccText", "cc", "cc"],
  ["bccText", "bcc", "bcc"],
];
type SnippetRecipients = Pick<Snippet, "to" | "cc" | "bcc">;

export interface SnippetInserted {
  /** the draft's change */
  patch: Partial<DraftFields>;
  /** where the caret goes: after the text put in */
  caret: number;
  /** whether it filled a recipient or the subject (besides its text) */
  filledFields: boolean;
  /** whether it filled Cc or Bcc: a composer that folds them shows them, so nobody is added unseen (Astra's review, 5) */
  filledCopies: boolean;
  /** Undo's change, from the draft as it is then: only what still holds what the snippet put there goes back (null: nothing) */
  undo(now: DraftFields): Partial<DraftFields> | null;
}

/**
 * A snippet into a plain-text draft: its text, filled, in place of the selection (`at`); its recipients and subject only
 * where the draft's are empty (never over a reply's "Re: …", never a subject the user typed). Recipients it fills are
 * Terno's (`auto`), as the desktop's insert marks them.
 */
export function insertSnippet(d: DraftFields, snippet: Pick<Snippet, "bodyText" | "subject" | "to" | "cc" | "bcc">, at: { start: number; end: number }, account: Pick<Account, "senderName" | "displayName"> | undefined): SnippetInserted {
  const patch: Partial<DraftFields> = {};
  const filled: { field: Field; value: string }[] = [];
  let auto = d.auto;
  for (const [field, key, autoKey] of FIELDS) {
    const value = snippet[key].trim();
    if (!value || d[field].trim() !== "") continue;
    patch[field] = value;
    auto = { ...auto, [autoKey]: parseAddressList(value).map((a) => a.email.toLowerCase()) };
    filled.push({ field, value });
  }
  if (auto !== d.auto) patch.auto = auto;
  const values = snippetValues(patch.toText ?? d.toText, account);
  const subject = fillText(snippet.subject, values).trim();
  const subjectFilled = subject !== "" && d.subject.trim() === "" && !d.subjectEdited;
  if (subjectFilled) {
    patch.subject = subject;
    patch.subjectEdited = true;
  }
  const text = fillText(snippet.bodyText, values);
  const start = Math.max(0, Math.min(at.start, at.end, d.bodyText.length));
  const end = Math.min(d.bodyText.length, Math.max(at.start, at.end));
  const bodyBefore = d.bodyText;
  const body = text ? `${bodyBefore.slice(0, start)}${text}${bodyBefore.slice(end)}` : bodyBefore;
  if (text) {
    patch.bodyText = body;
    // the phone writes plain text: an HTML body would keep the old words beside the new
    if (d.bodyHtml) patch.bodyHtml = "";
  }
  return {
    patch,
    caret: start + text.length,
    filledFields: filled.length > 0 || subjectFilled,
    filledCopies: filled.some((f) => f.field === "ccText" || f.field === "bccText"),
    undo(now) {
      const back: Partial<DraftFields> = {};
      for (const f of filled) if (now[f.field] === f.value) back[f.field] = "";
      if (filled.some((f) => back[f.field] === "")) {
        const keys = filled.filter((f) => back[f.field] === "").map((f) => FIELDS.find(([x]) => x === f.field)![2]);
        back.auto = { ...now.auto, ...Object.fromEntries(keys.map((k) => [k, []])) };
      }
      if (subjectFilled && now.subject === subject) {
        back.subject = "";
        back.subjectEdited = false;
      }
      // the text, while nothing was typed since
      if (text && now.bodyText === body) {
        back.bodyText = bodyBefore;
        // the rich body the insert let go goes back with its text (Neon's review, 8)
        if (d.bodyHtml && !now.bodyHtml) back.bodyHtml = d.bodyHtml;
      }
      return Object.keys(back).length ? back : null;
    },
  };
}

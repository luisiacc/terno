import { keptHtml, textAndPictures, textAndPicturesHtml, type SignaturePicture } from "@terno/client/signature-choice";
import type { Signature, SignatureFields, Snippet, SnippetFields } from "@terno/core";

/**
 * Plan 382 §4–§5: what a signature's and a snippet's page edit, and what they save. The page edits the name and the text;
 * the HTML it was opened with (`opened`) is saved as it was until the text is edited, so a new name never rewrites
 * formatting or pictures made on the desktop (Astra's review, 1). Plan 385 §5: a signature's page edits its pictures too
 * (each on its own line under the text), by its own model, not a snippet's (`textAndPictures`).
 */

type Opened = { text: string; html: string } | null;

export type SignatureView = { name: string; text: string; pictures: SignaturePicture[]; opened: Opened };
export const signatureEdit = {
  empty: { name: "", text: "", pictures: [], opened: null } as SignatureView,
  // a signature the phone can't edit (formatting, a picture beside text) keeps its pictures in its HTML, untouched
  view: (s: Signature | SignatureFields): SignatureView => ({ name: s.name, text: s.text, pictures: textAndPictures(s)?.pictures ?? [], opened: { text: s.text, html: s.html } }),
  fields: (v: SignatureView): SignatureFields => ({ name: v.name, text: v.text, html: textAndPicturesHtml(v, v.opened) }),
};

export type SnippetView = Omit<SnippetFields, "bodyHtml"> & { opened: Opened };
export const snippetEdit = {
  empty: { name: "", bodyText: "", subject: "", to: "", cc: "", bcc: "", opened: null } as SnippetView,
  view: (s: Snippet | SnippetFields): SnippetView => ({ name: s.name, bodyText: s.bodyText, subject: s.subject, to: s.to, cc: s.cc, bcc: s.bcc, opened: { text: s.bodyText, html: s.bodyHtml } }),
  fields: ({ opened, ...v }: SnippetView): SnippetFields => ({ ...v, bodyHtml: keptHtml(v.bodyText, opened) }),
};

/**
 * What a list shows besides its stored items (Astra's review, 6): each new one whose first save failed, under its id,
 * by the name it was given, to open and fix or discard.
 */
export function notStored(list: readonly { id: string }[] | null, unsaved: Record<string, { name: string }>): { id: string; name: string }[] {
  if (!list) return [];
  return Object.entries(unsaved)
    .filter(([id]) => !list.some((x) => x.id === id))
    .map(([id, f]) => ({ id, name: f.name }));
}

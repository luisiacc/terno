/** Plan 113 / 333: every education tip's id and its once-per-install key: no app imports (the e2e fixture reads them). */
export const TIPS = [
  // a new category is hidden from the Inbox: right-click → Show in Inbox brings it back
  "category-inbox",
  // plan 475: an invitation on an IMAP account while Calendar is off
  "calendar-invitation",
  // plan 142: the first follow-up on an open conversation: what the line is, and how it ends
  "followups-first",
  // (plan 145's "today-first" went with plan 207: the first-screen question says what What matters is)
  // plan 333: Move to… a third time: conversations can be dragged onto a category
  "category-drag",
  // plan 333: mail taken out of a category a second time: the category's note for the AI
  "category-ai-note",
  // plan 333: a new draft after five sends: snippets and ⌘;
  "snippets",
  // plan 443: Accounts folded with none kept: right-click the heading to keep some in view
  "accounts-fold",
] as const;
export type TipId = (typeof TIPS)[number];

export const tipKey = (id: TipId): string => `terno:${id}-tip`;

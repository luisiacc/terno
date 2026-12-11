import { signatureImages, signatureKind, type Account, type DraftSignature, type Signature } from "@terno/core";

/** Plan 351 (moved for the phone, plan 377 §4): which signature a draft goes out with. */

/** What a draft is sent with: its own choice, else its account's default for its mode (§2.4). */
export interface ResolvedSignature {
  /** the signature it comes from (null: an edited copy of one deleted since, or none) */
  id: string | null;
  html: string;
  text: string;
  /** the pictures it names (hashes) */
  images: string[];
  /** edited for this message */
  edited: boolean;
}

export function resolveSignature(d: { signature?: DraftSignature | null; accountId: number; mode: "new" | "reply" | "replyAll" | "forward" }, accounts: readonly Account[], list: readonly Signature[] | null): ResolvedSignature | null {
  const choice = d.signature ?? null;
  if (choice && choice.html !== undefined && choice.text !== undefined) return { id: choice.id, html: choice.html, text: choice.text, images: signatureImages(choice.html), edited: true };
  let id: string | null;
  if (choice) id = choice.id;
  else {
    const account = accounts.find((a) => a.id === d.accountId);
    id = account ? (signatureKind(d.mode) === "new" ? account.signatureNew : account.signatureReply) : null;
  }
  // one deleted since resolves to none (§2.4: sending another one quietly would be worse)
  const s = id ? list?.find((x) => x.id === id) : undefined;
  return s ? { id: s.id, html: s.html, text: s.text, images: signatureImages(s.html), edited: false } : null;
}


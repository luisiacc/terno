import { z } from "zod";

/**
 * Plan 351: signatures. One list for every account (as Gmail and Outlook
 * keep them); each account picks its default for new messages and for
 * replies, and each draft may pick another, none, or edit its own copy.
 * Kept on this device with the rest of the settings.
 */
export interface Signature {
  /** made by the renderer when the editor opens ("g_…"), so every autosave is the same signature */
  id: string;
  /** "" shows as "Untitled signature" */
  name: string;
  /** mail HTML from the editor; its pictures are `cid:terno-sig-<hash>@terno` (signatureImageCid) */
  html: string;
  /** its plain text: the text/plain part, the AI, previews */
  text: string;
  createdAt: number;
  updatedAt: number;
}

export const SIGNATURES_MAX = 50;
export const SIGNATURE_HTML_MAX = 64 * 1024;
export const SIGNATURE_TEXT_MAX = 10_000;
/** the whole list's JSON, so the settings value stays small to parse and write in both stores */
export const SIGNATURES_BYTES_MAX = 1024 * 1024;
export const SIGNATURE_IMAGES_PER = 6;
/** one picture, after the editor scaled it down */
export const SIGNATURE_IMAGE_MAX = 256 * 1024;
/** every stored picture together (their bytes) */
export const SIGNATURE_IMAGES_BYTES_MAX = 4 * 1024 * 1024;
export const SIGNATURE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

export const signatureIdSchema = z.string().regex(/^g_[A-Za-z0-9_-]{6,40}$/);
/** sha-256 of the bytes, its first 32 hex characters */
export const signatureImageHashSchema = z.string().regex(/^[0-9a-f]{32}$/);

/** A picture's content id in a signature's HTML and in the mail sent with it. */
export const signatureImageCid = (hash: string): string => `terno-sig-${hash}@terno`;
const CID_RE = /^terno-sig-([0-9a-f]{32})@terno$/;
/** The picture a content id names, if it is a signature's. */
export const signatureImageHash = (cid: string): string | null => CID_RE.exec(cid)?.[1] ?? null;

/** The pictures a signature's HTML names, once each, in order. */
export function signatureImages(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/\bsrc\s*=\s*["']?cid:terno-sig-([0-9a-f]{32})@terno/gi)) out.add(m[1]!.toLowerCase());
  return [...out];
}

/** Images only as our own pictures, never more than SIGNATURE_IMAGES_PER. */
const signatureHtml = z
  .string()
  .max(SIGNATURE_HTML_MAX)
  .refine((html) => [...html.matchAll(/<img\b[^>]*>/gi)].every((m) => /\bsrc\s*=\s*["']?cid:terno-sig-[0-9a-f]{32}@terno["'\s>]/i.test(m[0])), "A signature's pictures must be its own")
  .refine((html) => signatureImages(html).length <= SIGNATURE_IMAGES_PER, `A signature holds up to ${SIGNATURE_IMAGES_PER} pictures`);

/** What a save carries (the fields a user edits). */
export const signatureFieldsSchema = z.object({
  name: z.string().max(80),
  html: signatureHtml,
  text: z.string().max(SIGNATURE_TEXT_MAX),
});
export type SignatureFields = z.output<typeof signatureFieldsSchema>;

/** A signature as stored or carried by an export file (checked item by item). */
export const signatureSchema = signatureFieldsSchema.extend({
  id: signatureIdSchema,
  createdAt: z.number().int().min(0),
  updatedAt: z.number().int().min(0),
});

/** What a list of signatures weighs against SIGNATURES_BYTES_MAX. */
export const signaturesBytes = (list: readonly Signature[]): number => new TextEncoder().encode(JSON.stringify(list)).length;

/** The first line of a signature's text, for previews. */
export function signaturePreview(s: Pick<Signature, "text">, max = 120): string {
  const line = s.text.split("\n").find((l) => l.trim() !== "")?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** A stored picture (base64 bytes). */
export interface SignatureImage {
  mime: (typeof SIGNATURE_IMAGE_TYPES)[number];
  data: string;
}
export const signatureImageSchema = z.object({
  mime: z.enum(SIGNATURE_IMAGE_TYPES),
  data: z.string().max(Math.ceil(SIGNATURE_IMAGE_MAX / 3) * 4 + 4),
});

// ── per message

/**
 * A draft's signature (plan 351 §2.4). null (or absent): its From account's
 * default for its mode, live. `{ id: null }`: none. `{ id }`: that one as
 * saved. With `html` and `text`: edited for this message (its own copy).
 */
export interface DraftSignature {
  id: string | null;
  html?: string;
  text?: string;
}
export const draftSignatureSchema = z
  .object({ id: signatureIdSchema.nullable(), html: signatureHtml.optional(), text: z.string().max(SIGNATURE_TEXT_MAX).optional() })
  .strict()
  .refine((s) => (s.html === undefined) === (s.text === undefined), "An edited signature has both its HTML and its text");

/** A stored draft signature, or null for anything this version doesn't know (plan 267: read unknown, never fail). */
export function parseDraftSignature(json: string | null | undefined): DraftSignature | null {
  if (!json) return null;
  try {
    const r = draftSignatureSchema.safeParse(JSON.parse(json));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** Which default a draft of this mode follows. */
export const signatureKind = (mode: "new" | "reply" | "replyAll" | "forward"): "new" | "reply" => (mode === "new" ? "new" : "reply");

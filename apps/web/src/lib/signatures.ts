import {
  base64Bytes,
  bytesBase64,
  signatureImageCid,
  signatureImageHash,
  signatureImages,
  signatureKind,
  SIGNATURE_IMAGE_MAX,
  SIGNATURE_IMAGES_PER,
  type Account,
  type AttachmentRef,
  type DraftSignature,
  type Signature,
  type SignatureFields,
} from "@terno/core";
import { t } from "@terno/i18n";
import { parseHtml, parseImportedHtml, signatureText, toEmailHtml, type ImportedPicture } from "@terno/richtext";
import { client } from "~/rpc/connection";
import { getApp } from "~/state/app";
import { patchAccount } from "./accounts";
import { autosavedList, newItemId } from "./autosaved-list";
import type { Undo } from "./snack";
import { create } from "zustand";

/**
 * Plan 351: the signatures (one list, every account's), what a draft goes
 * out with, and their pictures. The list comes with the bootstrap and follows
 * the backend's `signatures` event, so a composer never waits for it.
 */

type Cleared = { accountId: number; kind: "new" | "reply" }[];

const signatures = autosavedList<Signature, SignatureFields, Cleared>({
  list: () => client.call("signatures.list", {}),
  save: (id, fields, base, force) => client.call("signatures.save", { ...fields, id, base, ...(force ? { force: true } : {}) }),
  remove: async (id) => (await client.call("signatures.delete", { id })).cleared,
  // Undo: the same signature, and the defaults it was where they're still empty (Codex critique 5: never over a newer choice)
  restore: async (id, fields, cleared) => {
    const saved = await client.call("signatures.save", { ...fields, id, base: null, restore: true });
    for (const { accountId, kind } of cleared) {
      const account = getApp().accounts.find((a) => a.id === accountId);
      const field = kind === "new" ? "signatureNew" : "signatureReply";
      if (account && account[field] === null) await patchAccount(accountId, { [field]: id }).catch(() => {});
    }
    return saved;
  },
  fieldsOf: ({ name, html, text }) => ({ name, html, text }),
});

export const useSignatures = signatures.useList;
export const { load: loadSignatures, reload: reloadSignatures, useSaveStatus, useUnsaved, beginEdit, unsavedContent, queueSave, flushSave, retrySave, keepMine, loadTheirs } = signatures;
export const deleteSignature = (s: Signature) => signatures.remove(s);
export const signaturesSaved = (capMs = 4000): Promise<boolean> => signatures.saved(capMs);
export const createSignature = (id: string, fields: SignatureFields): Promise<Signature> => signatures.createItem(id, fields);
export const resetSignaturesForTests = (): void => signatures.reset();
export const newSignatureId = (): string => newItemId("g_");

/** Which signature Settings → Signatures is editing (null: the list), as Snippets' (plan 93). */
export interface SignatureEditorState {
  editing: string | null;
  /** one not saved yet (New signature): created on its first change */
  fresh: boolean;
  /** the one just deleted: its Undo shows in the list (a snack would be under the dialog) */
  deleted: { id: string; name: string; undo: Undo } | null;
  /** a line the editor opens with (an import's outcome) */
  said: string | null;
}
export const useSignatureEditor = create<SignatureEditorState>(() => ({ editing: null, fresh: false, deleted: null, said: null }));
export const openSignatureEditor = (id: string, fresh = false): void => useSignatureEditor.setState({ editing: id, fresh });
export const closeSignatureEditor = (): void => useSignatureEditor.setState({ editing: null, fresh: false, said: null });

/** The bootstrap's list, then the backend's word on every change (another window's saves included). */
export function installSignatures(initial: readonly Signature[] | undefined): () => void {
  useSignatures.setState({ list: [...(initial ?? [])] });
  return client.on("signatures", (list) => useSignatures.setState({ list }));
}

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

/**
 * A choice from the Signature menu, as a draft edit: the pictures a send made the draft's files of (a send undone)
 * go with it, unless the new one names them too (Codex code review 8: they'd hold From, unseen).
 */
export function chooseSignature(d: { accountId: number; mode: "new" | "reply" | "replyAll" | "forward"; attachments?: readonly AttachmentRef[] }, id: string | null, accounts: readonly Account[], list: readonly Signature[] | null): { signature: DraftSignature; attachments?: AttachmentRef[] } {
  const signature = { id };
  const next = resolveSignature({ ...d, signature }, accounts, list);
  const files = d.attachments ?? [];
  const kept = files.filter((a) => { const hash = signatureImageHash(a.contentId ?? ""); return hash === null || (next?.images.includes(hash) ?? false); });
  return kept.length !== files.length ? { signature, attachments: kept } : { signature };
}

/** The draft's signature now, from the app's state. */
export const draftSignatureNow = (d: Parameters<typeof resolveSignature>[0]): ResolvedSignature | null => resolveSignature(d, getApp().accounts, useSignatures.getState().list);

/** The text the AI is told goes under its words (plan 351 revision 10): null for none. */
export const signatureTextFor = (d: Parameters<typeof resolveSignature>[0]): string | null => {
  const s = draftSignatureNow(d);
  return s && s.text.trim() ? s.text : null;
};

/** A signature as it goes: its text, and its HTML read through the schema (only schema HTML goes out). */
export function signatureParts(sig: ResolvedSignature | null): { text: string; html: string } {
  if (!sig) return { text: "", html: "" };
  return { text: sig.text, html: sig.html ? toEmailHtml(parseHtml(sig.html)) : "" };
}

/** What a draft's signature is now, as one value: a budget checked against another is checked again. */
export const signatureStamp = (d: Parameters<typeof resolveSignature>[0]): string => {
  const s = draftSignatureNow(d);
  return s ? `${s.id}\u0000${s.text}\u0000${s.html}` : "";
};

/** What the attachment budget counts for a draft's signature: its parts, and each picture not yet its file at its largest. */
export function signatureBudget(d: Parameters<typeof resolveSignature>[0] & { attachments?: readonly AttachmentRef[] }): { text: string; html: string; pictures: AttachmentRef[] } {
  const sig = draftSignatureNow(d);
  const pictures = (sig?.images ?? []).filter((h) => !d.attachments?.some((r) => r.contentId === signatureImageCid(h))).map((h): AttachmentRef => ({ assetId: `signature-${h}`, filename: "signature", mime: "image/png", size: pictureSizes.get(h) ?? SIGNATURE_IMAGE_MAX, contentId: signatureImageCid(h) }));
  // its stored HTML as it is (a budget needs its size, not the schema's reading: that is Send's)
  return { text: sig?.text ?? "", html: sig?.html ?? "", pictures };
}

// ── pictures

/** A signature's picture as an attachment ref: the draft's own file for it, if it has one. */
export const isSignatureImageRef = (ref: Pick<AttachmentRef, "contentId">): boolean => signatureImageHash(ref.contentId ?? "") !== null;

/**
 * §2.6 (revision 3): before a draft goes, each picture its signature names
 * becomes one of its files (one already there is kept), so the draft and then
 * the send own them like any image in the text. The refs to add.
 */
export async function signatureAttachments(accountId: number, sig: ResolvedSignature | null, have: readonly AttachmentRef[]): Promise<AttachmentRef[]> {
  if (!sig?.images.length) return [];
  const out: AttachmentRef[] = [];
  for (const hash of sig.images) {
    if (have.some((r) => r.contentId === signatureImageCid(hash))) continue;
    out.push(await client.call("signatures.attach", { accountId, hash }));
  }
  return out;
}

const urls = new Map<string, Promise<string | null>>();
/** each picture's bytes, once read or kept here: what the budget counts (the largest one can be until then; Astra review) */
const pictureSizes = new Map<string, number>();
/** A picture's URL for the editors (kept for the session: the pictures are few and small). */
export function signatureImageUrl(hash: string): Promise<string | null> {
  let url = urls.get(hash);
  if (!url) {
    url = client.call("signatures.image", { hash }).then(
      (img) => {
        if (!img) return null;
        const bytes = base64Bytes(img.dataBase64, SIGNATURE_IMAGE_MAX);
        pictureSizes.set(hash, bytes.length);
        return URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: img.mime }));
      },
      () => null,
    );
    urls.set(hash, url);
    // one that couldn't be read is asked again next time
    void url.then((u) => { if (!u) urls.delete(hash); });
  }
  return url;
}

const LONG_SIDE = 800;
const TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** A picture ready to keep: its bytes and its size in pixels. */
export interface PreparedPicture {
  bytes: Uint8Array;
  width: number;
  height: number;
}

/** Thrown with words the editor shows. */
export class SignatureImageError extends Error {}

/**
 * Revision 8: a picture for a signature: at most 800 px on its long side and
 * SIGNATURE_IMAGE_MAX bytes. A small one of an allowed type goes as it is (an
 * animated GIF stays animated); another is drawn again, as PNG when it has
 * transparency to keep, else JPEG, smaller until it fits.
 */
export async function prepareSignatureImage(file: Blob): Promise<PreparedPicture> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new SignatureImageError(t("signatures.error.imageType"));
  try {
    // WebP is drawn again: Terno's reader shows PNG, GIF and JPEG inline (Codex code review 13)
    const fitsAsIs = TYPES.has(file.type) && file.type !== "image/webp" && file.size <= SIGNATURE_IMAGE_MAX && Math.max(bitmap.width, bitmap.height) <= LONG_SIDE * 2;
    if (fitsAsIs) return { bytes: new Uint8Array(await file.arrayBuffer()), width: bitmap.width, height: bitmap.height };
    for (let side = LONG_SIDE; side >= 100; side = Math.floor(side * 0.75)) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const g = canvas.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      // PNG while it has transparency to keep; an opaque one (a photo, a screenshot) may go as JPEG, drawn on white so
      // nothing turns black (Gemini review: never a blurred thumbnail where a JPEG fits)
      const data = g.getImageData(0, 0, canvas.width, canvas.height).data;
      let transparent = false;
      for (let i = 3; i < data.length; i += 4) if (data[i]! < 255) { transparent = true; break; }
      const tries: [string, number | undefined][] = transparent ? [["image/png", undefined]] : [["image/png", undefined], ["image/jpeg", 0.9], ["image/jpeg", 0.8]];
      for (const [type, quality] of tries) {
        if (type === "image/jpeg") {
          g.globalCompositeOperation = "destination-over";
          g.fillStyle = "#ffffff";
          g.fillRect(0, 0, canvas.width, canvas.height);
          g.globalCompositeOperation = "source-over";
        }
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
        if (blob && blob.size <= SIGNATURE_IMAGE_MAX) return { bytes: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
      }
    }
    throw new SignatureImageError(t("signatures.picture.tooLarge"));
  } finally {
    bitmap.close();
  }
}

/**
 * §2.8: an account's signature from its provider (Gmail), as a new signature of the list, opened in the editor: its
 * pictures prepared and kept here, its HTML read with a paste's rules. "none" when the provider has none; how many
 * pictures couldn't come.
 */
export async function importSignature(account: Pick<Account, "id" | "email">, name: string): Promise<{ signature: Signature; skipped: number } | "none"> {
  const fetched = await client.call("signatures.fetchFrom", { accountId: account.id });
  if (!fetched) return "none";
  let skipped = fetched.skipped;
  const sources = fetched.images.map((img) => ({ url: img.url, blob: new Blob([base64Bytes(img.dataBase64, IMPORT_PICTURE_MAX) as Uint8Array<ArrayBuffer>], { type: img.mime }) }));
  // pictures carried in the HTML itself (data: URLs) need no network (Astra review)
  for (const url of dataPictureUrls(fetched.html)) {
    const blob = dataUrlBlob(url);
    if (blob) sources.push({ url, blob });
    // one this can't read (an SVG, say) is said, never silently left out (Gemini review)
    else skipped++;
  }
  const pictures = new Map<string, ImportedPicture>();
  for (const { url, blob } of sources) {
    if (pictures.size >= SIGNATURE_IMAGES_PER) {
      skipped++;
      continue;
    }
    try {
      const prepared = await prepareSignatureImage(blob);
      pictures.set(url, { cid: signatureImageCid(await keepSignatureImage(prepared.bytes)), width: prepared.width, height: prepared.height });
    } catch {
      skipped++;
    }
  }
  const doc = parseImportedHtml(fetched.html, pictures);
  const html = toEmailHtml(doc), text = signatureText(doc);
  // its account's defaults where empty (Codex code review 11), never others'; a name within the editor's limit (Astra review)
  const signature = await client.call("signatures.save", { id: newSignatureId(), base: null, name: name.slice(0, 80), html, text, forAccount: account.id });
  signatures.put(signature);
  return { signature, skipped };
}

/** a picture brought in, before it is scaled down to a signature's (the backend's IMPORT_IMAGE_MAX) */
const IMPORT_PICTURE_MAX = 4 * 1024 * 1024;

/** The data: pictures an HTML names, once each (every one: those this can't read are counted as left out). */
export function dataPictureUrls(html: string): string[] {
  const out = new Set<string>();
  for (const img of new DOMParser().parseFromString(html, "text/html").querySelectorAll("img[src]")) {
    const src = img.getAttribute("src")!.trim();
    if (/^data:/i.test(src)) out.add(src);
  }
  return [...out];
}

/** A data: picture's bytes (PNG, JPEG, GIF or WebP, base64, parameters allowed), at most 4 MB; null when it isn't one. */
export function dataUrlBlob(url: string): Blob | null {
  const m = /^data:(image\/(?:png|jpe?g|gif|webp))((?:;[^;,]*)*);base64,([A-Za-z0-9+/=\s]+)$/i.exec(url);
  if (!m) return null;
  try {
    return new Blob([base64Bytes(m[3]!.replace(/\s+/g, ""), IMPORT_PICTURE_MAX) as Uint8Array<ArrayBuffer>], { type: m[1]!.toLowerCase().replace("jpg", "jpeg") });
  } catch {
    return null;
  }
}

/** Keeps a prepared picture; its hash, and its URL already known (no read back). */
export async function keepSignatureImage(bytes: Uint8Array): Promise<string> {
  const { hash, mime } = await client.call("signatures.putImage", { dataBase64: bytesBase64(bytes) });
  pictureSizes.set(hash, bytes.length);
  if (!urls.has(hash)) urls.set(hash, Promise.resolve(URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }))));
  return hash;
}

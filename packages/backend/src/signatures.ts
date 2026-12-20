import { senderChoices } from "@terno/core";
import {
  sameSender,
  ATTACHMENT_CHUNK,
  base64Bytes,
  bytesBase64,
  parseDraftSignature,
  signatureImageCid,
  signatureImages,
  signatureImageSchema,
  signatureSchema,
  SIGNATURE_IMAGE_MAX,
  SIGNATURE_IMAGES_BYTES_MAX,
  SIGNATURES_BYTES_MAX,
  SIGNATURES_MAX,
  type Account,
  type AccountPatch,
  type AttachmentRef,
  type Signature,
  type SignatureFields,
  type SignatureImage,
} from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { lineHtml } from "@terno/richtext/quote";
import type { MailStore } from "@terno/store";
import type { SyncedWrite } from "./settings";
import { settingsList, type SaveItem } from "./settings-list";
import { accountEdits } from "./sync/kinds/accounts";
import type { SyncRecorder } from "./sync/kinds/recorder";

/**
 * Plan 351: signatures, one list for every account under the settings key
 * "signatures" (plan 93's settings-list), their pictures apart under
 * "signature-images" (content-addressed), and each account's defaults in its
 * preferences. `SignatureBook` is what the rest of the backend reads. Plan 348
 * syncs the person's own changes of all three (`sync/kinds/signatures.ts`).
 */

export const SIGNATURES_KEY = "signatures";
export const IMAGES_KEY = "signature-images";

const list = settingsList<Signature, SignatureFields>({
  key: SIGNATURES_KEY,
  schema: signatureSchema,
  max: SIGNATURES_MAX,
  bytesMax: SIGNATURES_BYTES_MAX,
  tooMany: () => L("signatures.error.tooMany", { max: SIGNATURES_MAX }),
  tooLarge: () => L("signatures.error.tooLarge"),
  changed: () => L("signatures.error.changed"),
  build: (id, f, createdAt, updatedAt) => ({ id, name: f.name, html: f.html, text: f.text, createdAt, updatedAt }),
});

/** What is stored, keeping only valid signatures. */
export const readSignatures = (raw: unknown): Signature[] => list.readList(raw);

type Store = Pick<MailStore, "settings" | "accounts" | "drafts" | "attachments">;
export type Kind = "new" | "reply";
export type DefaultsCleared = { accountId: number; kind: Kind }[];

const defaultOf = (a: Pick<Account, "signatureNew" | "signatureReply">, kind: Kind) => (kind === "new" ? a.signatureNew : a.signatureReply);
const patchOf = (kind: Kind, id: string | null): AccountPatch => (kind === "new" ? { signatureNew: id } : { signatureReply: id });

/** The image type its bytes say, if it is one a signature may hold. */
export function sniffImage(bytes: Uint8Array): SignatureImage["mime"] | null {
  const at = (i: number, ...b: number[]) => b.every((x, k) => bytes[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

async function hashOf(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Plan 351 §2.3: an old signature's id, from its account's address (FNV-1a, 8 hex characters). */
export function legacyId(email: string): string {
  let h = 0x811c9dc5;
  for (const c of email.toLowerCase()) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193) >>> 0;
  return `g_legacy_${h.toString(16).padStart(8, "0")}`;
}

export function readImages(raw: unknown): Record<string, SignatureImage> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, SignatureImage> = {};
  for (const [hash, value] of Object.entries(raw as Record<string, unknown>)) {
    const r = signatureImageSchema.safeParse(value);
    if (r.success && /^[0-9a-f]{32}$/.test(hash)) out[hash] = r.data;
  }
  return out;
}
const imageBytes = (img: SignatureImage) => Math.floor((img.data.length * 3) / 4);

/** without a recorder: the store's own unit */
const plainWrite: SyncedWrite = { update: (store, key, fallback, fn) => store.settings.update(key, fallback, fn) };

/** Plan 348: the recorder the person's own changes go through (records in the change's own unit). */
export type SignatureSync = Pick<SyncRecorder, "update" | "change" | "written">;

export class SignatureBook {
  private cached: Signature[] | null = null;
  private images: Record<string, SignatureImage> | null = null;

  constructor(
    private readonly store: Store,
    /** told after every change of the list (the `signatures` event) or of an account's defaults (`accounts`) */
    private readonly changed: { signatures(list: Signature[]): void; accounts(): Promise<void> },
    /** plan 348: the person's own changes are recorded for their other devices; another device's never are */
    private readonly sync: () => SignatureSync | undefined = () => undefined,
  ) {}

  /** An account's defaults as the person set them (recorded as its `acct` fields). */
  async setDefaults(account: Account, patch: Pick<AccountPatch, "signatureNew" | "signatureReply">): Promise<void> {
    const sync = this.sync();
    const change = sync ? await sync.change(accountEdits(account, patch)) : null;
    await this.store.accounts.update(account.id, patch, change);
    sync?.written(change);
  }

  async list(): Promise<Signature[]> {
    this.cached ??= await list.list(this.store);
    return this.cached;
  }

  /** The text an account's mail of this kind gets ("" for none): the AI's prompt, an agent's send, a forward. */
  async textFor(account: Pick<Account, "signatureNew" | "signatureReply" | "aliasSignatures">, kind: Kind, sendAs?: string): Promise<string> {
    const id = sendAs ? account.aliasSignatures?.find((s) => sameSender(s.email, sendAs) && s.mode === kind)?.id : defaultOf(account, kind);
    if (!id) return "";
    return (await this.list()).find((s) => s.id === id)?.text ?? "";
  }

  /** Every signature's text: what to strip from sent mail before reading how the user writes. */
  async texts(): Promise<string[]> {
    return (await this.list()).map((s) => s.text).filter((t) => t.trim() !== "");
  }

  private async put(saved: Signature[]): Promise<void> {
    this.cached = [...saved].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.createdAt - b.createdAt);
    this.changed.signatures(this.cached);
  }

  async save(p: SignatureFields & SaveItem, now: number, o: { restore?: boolean; forAccount?: number; forAlias?: string } = {}): Promise<Signature> {
    if (o.forAlias && (!o.forAccount || !senderChoices(await this.store.accounts.get(o.forAccount) ?? {}).some((a) => sameSender(a.ref, o.forAlias)))) throw new RpcError("BAD_REQUEST", L("errors.gmail.sendAs"));
    const missing = await this.missingImages(p.html);
    if (missing) throw new RpcError("BAD_REQUEST", L("signatures.error.imageMissing"));
    const r = await list.save(this.store, p, now, this.sync());
    this.cached = null;
    // plan 504: who a new one is the default of. An Undo's puts back its own slots (Codex code review 1); one imported for
    // an address or made from its draft is that address's, where empty (11); one made in Settings is the only address's
    // when it's the first, and with several (accounts, or an account's aliases) nobody's until it's used
    try {
      if (r.created && !o.restore) {
        const accounts = await this.store.accounts.list();
        const owner = o.forAccount !== undefined ? accounts.find((a) => a.id === o.forAccount) : accounts.length === 1 && !senderChoices(accounts[0]!).length && r.list.length === 1 ? accounts[0] : undefined;
        if (owner) await this.giveTo(owner, r.item.id, o.forAlias);
      }
    } finally {
      // told last, so no window shows it as nobody's for a moment; the list as it is now (another save may have come in)
      this.cached = null;
      this.changed.signatures(await this.list());
    }
    return r.item;
  }

  /**
   * Plan 504: which of an address's defaults are empty. An account's that names a signature not here yet is one its other
   * device set (plan 348: it may come first), never empty; an alias's stay on this device, so one gone was deleted.
   */
  private async emptySlots(a: Account, sendAs?: string | null): Promise<Kind[]> {
    const kinds = ["new", "reply"] as const;
    if (!sendAs) return kinds.filter((kind) => !defaultOf(a, kind));
    const list = await this.list();
    return kinds.filter((kind) => !a.aliasSignatures?.some((s) => sameSender(s.email, sendAs) && s.mode === kind && list.some((x) => x.id === s.id)));
  }

  /** Makes it an address's defaults, where empty (the account's own address, or its alias `sendAs`). */
  private async giveTo(a: Account, id: string, sendAs?: string | null): Promise<void> {
    const empty = await this.emptySlots(a, sendAs);
    if (!empty.length) return;
    if (sendAs) for (const mode of empty) await this.store.accounts.update(a.id, { aliasSignature: { email: sendAs, mode, id } });
    else await this.setDefaults(a, Object.assign({}, ...empty.map((kind) => patchOf(kind, id))));
    await this.changed.accounts();
  }

  /**
   * Plan 504: picked in a draft from this address: one with no signature of its own keeps it, for new messages and
   * replies. One that has either default chose already: the pick is that message's alone.
   */
  async use(id: string, accountId: number, sendAs?: string | null): Promise<void> {
    const a = await this.store.accounts.get(accountId);
    if (!a || !(await this.exists(id)) || (sendAs && !senderChoices(a).some((s) => sameSender(s.ref, sendAs)))) return;
    if ((await this.emptySlots(a, sendAs)).length === 2) await this.giveTo(a, id, sendAs);
  }

  /** Deletes one and clears it from the defaults that named it (what Undo puts back). */
  async remove(id: string): Promise<DefaultsCleared> {
    await list.remove(this.store, id, this.sync());
    this.cached = null;
    this.changed.signatures(await this.list());
    const cleared: DefaultsCleared = [];
    for (const a of await this.store.accounts.list()) {
      for (const kind of ["new", "reply"] as const) {
        if (defaultOf(a, kind) !== id) continue;
        await this.setDefaults(a, patchOf(kind, null));
        cleared.push({ accountId: a.id, kind });
      }
    }
    if (cleared.length) await this.changed.accounts();
    return cleared;
  }

  async importItems(items: readonly Signature[]): Promise<number> {
    const added = await list.importItems(this.store, items, this.sync());
    this.cached = null;
    if (added) this.changed.signatures(await this.list());
    return added;
  }

  /**
   * Plan 348: signatures as another device has them (each by its id; null: deleted there), in remote mode: no defaults
   * change here (another device's are its `acct` records; a default naming one deleted resolves to none), and this Mac's
   * limits hold.
   */
  async applySynced(changes: readonly { id: string; item: Signature | null }[]): Promise<void> {
    await this.put(await list.writeSynced(this.store, changes));
  }

  /** Whether a default may name this id (null always may). */
  async exists(id: string | null): Promise<boolean> {
    return id === null || (await this.list()).some((s) => s.id === id);
  }

  // ── pictures

  private async allImages(): Promise<Record<string, SignatureImage>> {
    this.images ??= readImages(await this.store.settings.get<unknown>(IMAGES_KEY, {}));
    return this.images;
  }

  private async missingImages(html: string): Promise<boolean> {
    const named = signatureImages(html);
    if (!named.length) return false;
    const have = await this.allImages();
    return named.some((h) => !have[h]);
  }

  /**
   * Keeps a picture (its bytes, base64); its hash. The same bytes twice are
   * one picture. One that wouldn't fit first drops the pictures nothing names
   * (revision 2: never at a delete, so its Undo still finds them).
   */
  async putImage(dataBase64: string): Promise<{ hash: string; mime: SignatureImage["mime"] }> {
    const bytes = base64Bytes(dataBase64, SIGNATURE_IMAGE_MAX);
    const mime = sniffImage(bytes);
    if (!mime) throw new RpcError("BAD_REQUEST", L("signatures.error.imageType"));
    const hash = await hashOf(bytes);
    const data = bytesBase64(bytes);
    const fits = (images: Record<string, SignatureImage>) => Object.values(images).reduce((n, img) => n + imageBytes(img), 0) + bytes.length <= SIGNATURE_IMAGES_BYTES_MAX;
    const have = await this.allImages();
    const named = have[hash] || fits(have) ? null : await this.namedImages();
    // plan 348: what the drop takes off goes off the account too (`signatureImageEdits`)
    this.images = await (this.sync() ?? plainWrite).update<unknown, Record<string, SignatureImage>>(this.store, IMAGES_KEY, {}, (raw) => {
      let images = readImages(raw);
      if (images[hash]) return { value: images, result: images };
      if (!fits(images) && named) images = Object.fromEntries(Object.entries(images).filter(([h]) => named.has(h)));
      if (!fits(images)) throw new RpcError("BAD_REQUEST", L("signatures.error.imagesFull"));
      const next = { ...images, [hash]: { mime, data } };
      return { value: next, result: next };
    });
    return { hash, mime };
  }

  /** The pictures a signature or a draft's own copy names. */
  private async namedImages(): Promise<Set<string>> {
    const named = new Set<string>();
    for (const s of await this.list()) for (const h of signatureImages(s.html)) named.add(h);
    for (const d of await this.store.drafts.list()) {
      const sig = parseDraftSignature(d.signature_json ?? null);
      if (sig?.html) for (const h of signatureImages(sig.html)) named.add(h);
    }
    return named;
  }

  /** Plan 348: this Mac's pictures a signature names (what its other devices get). */
  async namedSignatureImages(): Promise<Map<string, SignatureImage>> {
    const have = await this.allImages();
    const out = new Map<string, SignatureImage>();
    for (const s of await this.list()) for (const h of signatureImages(s.html)) if (have[h]) out.set(h, have[h]);
    return out;
  }

  /**
   * Plan 348: a picture another device sent (remote mode, nothing recorded): kept only when its bytes are its hash's and
   * a picture's type; one that wouldn't fit first drops the pictures nothing here names, as `putImage` does.
   */
  async putSyncedImage(hash: string, img: SignatureImage): Promise<void> {
    const bytes = base64Bytes(img.data, SIGNATURE_IMAGE_MAX);
    if ((await hashOf(bytes)) !== hash || sniffImage(bytes) !== img.mime) throw new RpcError("BAD_REQUEST", L("signatures.error.imageType"));
    const fits = (images: Record<string, SignatureImage>) => Object.values(images).reduce((n, i) => n + imageBytes(i), 0) + bytes.length <= SIGNATURE_IMAGES_BYTES_MAX;
    const have = await this.allImages();
    const named = have[hash] || fits(have) ? null : await this.namedImages();
    this.images = await this.store.settings.update<unknown, Record<string, SignatureImage>>(IMAGES_KEY, {}, (raw) => {
      let images = readImages(raw);
      if (images[hash]) return { value: images, result: images };
      if (!fits(images) && named) images = Object.fromEntries(Object.entries(images).filter(([h]) => named.has(h)));
      if (!fits(images)) throw new RpcError("BAD_REQUEST", L("signatures.error.imagesFull"));
      const next = { ...images, [hash]: { mime: img.mime, data: bytesBase64(bytes) } };
      return { value: next, result: next };
    });
    // the windows draw the signatures again, now with this picture
    this.changed.signatures(await this.list());
  }

  async image(hash: string): Promise<SignatureImage | null> {
    return (await this.allImages())[hash] ?? null;
  }

  /**
   * §2.6: a picture as an inline part of a message about to go from this
   * account: a sealed attachment of its own, so a scheduled send keeps it
   * whatever happens to the signature.
   */
  async attach(accountId: number, hash: string, now: number): Promise<AttachmentRef> {
    const img = await this.image(hash);
    if (!img) throw new RpcError("NOT_FOUND", L("signatures.error.imageMissing"));
    const bytes = base64Bytes(img.data, SIGNATURE_IMAGE_MAX);
    const ext = img.mime.slice("image/".length).replace("jpeg", "jpg");
    const ref = await this.store.attachments.create({ accountId, filename: `signature.${ext}`, mime: img.mime, size: bytes.length, contentId: signatureImageCid(hash), now });
    for (let offset = 0, index = 0; offset < bytes.length; offset += ATTACHMENT_CHUNK, index++) {
      await this.store.attachments.append(accountId, ref.assetId, index, bytesBase64(bytes.subarray(offset, offset + ATTACHMENT_CHUNK)));
    }
    await this.store.attachments.seal(accountId, ref.assetId);
    return ref;
  }

  // ── before plan 351

  /**
   * §2.3, once at start: an account's old plain-text signature becomes one of
   * the list (its id from the account, so a run cut short and repeated makes
   * one), its defaults where unset, and leaves its preferences.
   */
  async adoptLegacy(now: number): Promise<number> {
    let adopted = 0;
    for (const a of await this.store.accounts.list()) {
      const stored = await this.store.accounts.config<{ signature?: unknown }>(a.id);
      const text = typeof stored?.config.signature === "string" ? stored.config.signature.replace(/\s+$/, "") : "";
      if (!stored || stored.config.signature === undefined) continue;
      const patch: AccountPatch = { dropLegacySignature: true };
      if (text.trim()) {
        // from the address (Codex code review 4): a backup carried to another install never meets another account's
        const id = legacyId(a.email);
        if (!(await this.list()).some((s) => s.id === id)) {
          const html = text.split(/\r\n?|\n/).map((line) => `<div>${line ? lineHtml(line) : "<br>"}</div>`).join("");
          // revision 6: one that can't be made (too long, the list full) keeps the old field, untouched
          await list.save(this.store, { id, base: null, name: a.email.slice(0, 80), html, text }, now).catch(() => null);
          this.cached = null;
        }
        if (!(await this.list()).some((s) => s.id === id)) continue;
        if (!a.signatureNew) patch.signatureNew = id;
        if (!a.signatureReply) patch.signatureReply = id;
      }
      await this.store.accounts.update(a.id, patch);
      adopted++;
    }
    if (adopted) {
      this.changed.signatures(await this.list());
      await this.changed.accounts();
    }
    return adopted;
  }
}


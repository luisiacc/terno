import { signatureImageHashSchema, signatureImages, signatureSchema, SIGNATURE_IMAGE_TYPES, SIGNATURES_BYTES_MAX, SIGNATURES_MAX, type Signature, type SignatureImage } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import type { SyncRecord } from "@terno/store";
import type { KindAdapter, LocalValue, SettleContext } from "../kinds";
import { listEdits, listKind } from "./lists";
import type { RecordEdit } from "./recorder";
import { InvalidRecord, parseJson } from "./settings";

/**
 * Plan 348 after plan 351: the signatures (one list for every account) sync as snippets do, each a record by its id
 * (`signature`, the settings family, `listKind`); each account's defaults are `acct` fields (`signatureNew`,
 * `signatureReply`). Their pictures are content-addressed and too large for one record (≤ 256 KB, base64 past 128 KB),
 * so each goes as up to four `sigImage` parts keyed `<hash>.<i>`: written with the first saved signature that names a
 * picture the account doesn't hold, put together here only when every part has come and the bytes match the hash. They
 * never change, so they're ungated (no first-join decision: the union, uploaded once in background slices) and a picture
 * is taken off the account only when the person's own picture store drops it (full, and no signature names it); a picture
 * deleted elsewhere stays here until this Mac's own store drops it.
 */

export const SIGNATURE_KIND = "signature";
export const SIG_IMAGE_KIND = "sigImage";

/** a part's base64 characters: a multiple of 4 (each part decodes alone), 64 KB of bytes, well inside a record's 128 KB */
export const PART_CHARS = 87_384;
/** a picture's parts at most (SIGNATURE_IMAGE_MAX's base64 in PART_CHARS) */
const PARTS_MAX = 4;

export const partKey = (hash: string, i: number): string => `${hash}.${i}`;

interface Part {
  mime: SignatureImage["mime"];
  /** how many parts the picture has */
  n: number;
  data: string;
}

/** A picture as its records' values, in order. */
export function pictureParts(hash: string, img: SignatureImage): { key: string; value: Part }[] {
  const n = Math.max(1, Math.ceil(img.data.length / PART_CHARS));
  return Array.from({ length: n }, (_, i) => ({ key: partKey(hash, i), value: { mime: img.mime, n, data: img.data.slice(i * PART_CHARS, (i + 1) * PART_CHARS) } }));
}

function readPart(key: string, value: string): { hash: string; i: number; part: Part } | null {
  const m = /^([0-9a-f]{32})\.(\d)$/.exec(key);
  const v = parseJson(value) as Partial<Part> | null;
  if (!m || !signatureImageHashSchema.safeParse(m[1]).success || !v || typeof v !== "object") return null;
  const i = Number(m[2]);
  const okMime = (SIGNATURE_IMAGE_TYPES as readonly string[]).includes(v.mime as string);
  if (!okMime || !Number.isInteger(v.n) || v.n! < 1 || v.n! > PARTS_MAX || i >= v.n! || typeof v.data !== "string" || v.data.length > PART_CHARS) return null;
  return { hash: m[1]!, i, part: v as Part };
}

export interface SignatureSyncHost {
  /** the stored picture, if this Mac has it */
  image(hash: string): Promise<SignatureImage | null>;
  mirrored(kind: string, key: string): Promise<SyncRecord | null>;
}

/**
 * The records a write of the signatures changes: each one saved or deleted, and the pictures of those saved that the
 * account doesn't hold yet (a picture already up isn't sent again on every autosave).
 */
export async function signatureEdits(host: SignatureSyncHost, before: readonly Signature[], after: readonly Signature[]): Promise<RecordEdit[]> {
  const edits = listEdits(SIGNATURE_KIND, before, after);
  const named = new Set<string>();
  for (const e of edits) if (!("deleted" in e)) for (const h of signatureImages((e.value as Signature).html)) named.add(h);
  for (const hash of named) {
    const up = await host.mirrored(SIG_IMAGE_KIND, partKey(hash, 0));
    if (up && !up.deleted) continue;
    const img = await host.image(hash);
    if (img) for (const p of pictureParts(hash, img)) edits.push({ kind: SIG_IMAGE_KIND, key: p.key, value: p.value });
  }
  return edits;
}

/** The records a write of the pictures changes: the parts of those the person's own store dropped, where the account has them. */
export async function signatureImageEdits(host: Pick<SignatureSyncHost, "mirrored">, before: Readonly<Record<string, SignatureImage>>, after: Readonly<Record<string, SignatureImage>>): Promise<RecordEdit[]> {
  const edits: RecordEdit[] = [];
  for (const [hash, img] of Object.entries(before)) {
    if (after[hash]) continue;
    for (const p of pictureParts(hash, img)) {
      const up = await host.mirrored(SIG_IMAGE_KIND, p.key);
      if (up && !up.deleted) edits.push({ kind: SIG_IMAGE_KIND, key: p.key, deleted: true });
    }
  }
  return edits;
}

export interface SignatureKindsHost {
  signatures(): Promise<Signature[]>;
  /** each by its id, null: gone (remote mode: no defaults change, this Mac's limits hold) */
  applySignatures(changes: readonly { id: string; item: Signature | null }[]): Promise<void>;
  /** this Mac's pictures that a signature names (what goes up) */
  namedImages(): Promise<Map<string, SignatureImage>>;
  hasImage(hash: string): Promise<boolean>;
  /** a picture another device sent (remote mode): its bytes are checked against its hash; a BAD_REQUEST: it doesn't fit here */
  putImage(hash: string, img: SignatureImage): Promise<void>;
}

export function signatureKinds(host: SignatureKindsHost): KindAdapter[] {
  const list = listKind<Signature>({ kind: SIGNATURE_KIND, schema: signatureSchema, max: SIGNATURES_MAX, bytesMax: SIGNATURES_BYTES_MAX, items: () => host.signatures(), apply: (changes) => host.applySignatures(changes) });

  /** every picture whose parts have all come and that this Mac doesn't have yet, put together */
  const settle = async (ctx: SettleContext) => {
    const have = new Map<string, boolean>();
    const missing = new Map<string, { mime: Part["mime"]; n: number; parts: (string | undefined)[] }>();
    for await (const r of ctx.records(SIG_IMAGE_KIND)) {
      if (r.deleted) continue;
      const p = readPart(r.key, r.value);
      if (!p) continue;
      if (!have.has(p.hash)) have.set(p.hash, await host.hasImage(p.hash));
      if (have.get(p.hash)) continue;
      const m = missing.get(p.hash) ?? { mime: p.part.mime, n: p.part.n, parts: [] };
      // parts of one picture agree on its type and count (a mixed set is never put together)
      if (m.mime !== p.part.mime || m.n !== p.part.n) continue;
      m.parts[p.i] = p.part.data;
      missing.set(p.hash, m);
    }
    for (const [hash, m] of missing) {
      if (m.parts.filter((x) => x !== undefined).length !== m.n) continue;
      try {
        await host.putImage(hash, { mime: m.mime, data: m.parts.join("") });
      } catch (error) {
        // not its hash's bytes, or no room here: it stays in the mirror, and the signature shows without it
        if (!(error instanceof RpcError && error.code === "BAD_REQUEST")) throw error;
      }
    }
  };

  const images: KindAdapter = {
    kind: SIG_IMAGE_KIND,
    family: null,
    whole: true,
    applyRemote: async (c) => {
      // a deletion takes nothing off here (this Mac's own store decides); parts are put together once all have come
      if (!c.deleted && !readPart(c.key, c.value)) throw new InvalidRecord();
    },
    localValues: async (after, limit) => {
      const out: LocalValue[] = [];
      for (const [hash, img] of await host.namedImages()) for (const p of pictureParts(hash, img)) if (after === null || p.key > after) out.push({ key: p.key, value: JSON.stringify(p.value) });
      return out.sort((a, b) => (a.key < b.key ? -1 : 1)).slice(0, limit);
    },
    settle,
  };
  return [list, images];
}

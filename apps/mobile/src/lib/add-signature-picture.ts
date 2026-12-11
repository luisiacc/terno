import { pictureWidth, roomForPicture, type SignaturePicture } from "@terno/client/signature-choice";
import { signaturePictureHash } from "@terno/client/signature-image";
import { base64Bytes, SIGNATURE_IMAGE_MAX, SIGNATURE_IMAGES_PER } from "@terno/core";
import { t } from "@terno/i18n";
import { PictureError, type ReadyPicture } from "../host/pick-picture";
import type { Later } from "./edited-value";

/** What adding a picture needs: the editing session that asked, the system's picker, and the backend's store. */
export interface AddPicture<V extends { pictures: SignaturePicture[] }> {
  /** the editing session that asked: the result goes only to it */
  asked: Later<V>;
  /** the signature's pictures as they are now */
  pictures(): readonly SignaturePicture[];
  /** one picture from the photo library, made ready (null: none chosen) */
  pick(): Promise<ReadyPicture | null>;
  /** kept by the backend (`signatures.putImage`) */
  put(base64: string): Promise<{ hash: string; mime: string }>;
  /** shown from its own bytes */
  seed(hash: string, mime: string, base64: string): void;
}

/**
 * Plan 385 §5: one picture added under a signature's text, from the photo library. Its hash is known before it's kept,
 * so a picture already in the signature always goes in again and a seventh different one never goes up (Astra's code
 * review, 7). An editing session that ended meanwhile (the page went, "Load theirs") gets nothing: no upload after it,
 * no picture, no word (5). What to say, or null.
 */
export async function addSignaturePicture<V extends { pictures: SignaturePicture[] }>(o: AddPicture<V>): Promise<string | null> {
  const tooMany = t("signatures.picture.tooMany", { max: SIGNATURE_IMAGES_PER });
  const { asked } = o;
  try {
    const ready = await o.pick();
    if (!ready || !asked.live()) return null;
    const hash = await signaturePictureHash(base64Bytes(ready.base64, SIGNATURE_IMAGE_MAX));
    if (!asked.live()) return null;
    if (!roomForPicture(o.pictures(), hash)) return tooMany;
    const kept = await o.put(ready.base64);
    if (!asked.live()) return null;
    o.seed(kept.hash, kept.mime, ready.base64);
    let room = true;
    asked.apply((now) => {
      room = roomForPicture(now.pictures, kept.hash);
      return room ? ({ pictures: [...now.pictures, { hash: kept.hash, width: pictureWidth(ready.width) }] } as Partial<V>) : {};
    });
    return room ? null : tooMany;
  } catch (error) {
    if (!asked.live()) return null;
    // its own words (too large, not a picture), or the backend's as they are (no room left for pictures)
    const said = error instanceof Error ? error.message : String(error);
    return error instanceof PictureError || (error as { code?: string } | null)?.code ? said : [t("signatures.picture.failed"), said].filter(Boolean).join(" ");
  }
}

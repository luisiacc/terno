import { fitsSignature, keptAsIs, signatureEncodings, signatureSizes, type SignatureEncoding } from "@terno/client/signature-image";
import { bytesBase64 } from "@terno/core";
import { t } from "@terno/i18n";
import { File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { launchImageLibraryAsync, UIImagePickerPreferredAssetRepresentationMode } from "expo-image-picker";

/**
 * Plan 385 §5: a picture for a signature, from the system's photo picker: images only, one at a time (not the composer's
 * paperclip, which takes videos and several files; Astra's review 4). It's made ready on the phone by the desktop's ladder
 * (`@terno/client/signature-image`): one small enough of a type every reader shows goes as it is; another is drawn again
 * by the system, smaller each try, until its real encoded bytes fit. The picker's and the drawings' copies go after.
 */

/** A picture ready to keep: its bytes (base64, as `signatures.putImage` takes them), type and size in pixels. */
export interface ReadyPicture {
  base64: string;
  mime: string;
  width: number;
  height: number;
}

/** Thrown with words the page shows. */
export class PictureError extends Error {}

/** what the picker handed over */
export interface PickedImage {
  uri: string;
  mime: string;
  width: number;
  height: number;
}

/** what making it ready needs of the system */
export interface PictureIo {
  /** the file's length (null: unknown) */
  size(uri: string): number | null;
  /** the file's bytes, as they are */
  read(uri: string): Promise<Uint8Array>;
  /** the picture drawn at `size` and encoded; its base64 */
  draw(uri: string, size: { width: number; height: number }, encoding: SignatureEncoding): Promise<{ base64: string; width: number; height: number }>;
}

/** The bytes a base64 string holds, without decoding it. */
export function base64Size(b64: string): number {
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

/** types that never have transparency to keep: a JPEG (a HEIC photo comes as one) may go as JPEG again */
const OPAQUE = new Set(["image/jpeg", "image/jpg", "image/heic", "image/heif"]);

export async function readyPicture(picked: PickedImage, io: PictureIo): Promise<ReadyPicture> {
  const mime = picked.mime.toLowerCase();
  if (!mime.startsWith("image/") || !picked.width || !picked.height) throw new PictureError(t("signatures.error.imageType"));
  const asIs = (bytes: number) => keptAsIs({ type: mime, bytes, width: picked.width, height: picked.height });
  // read whole only when it may go as it is (a 12 MB photo never is), and kept by its real length
  const known = io.size(picked.uri);
  const bytes = known !== null && asIs(known) ? await io.read(picked.uri).catch(() => null) : null;
  if (bytes && asIs(bytes.length)) return { base64: bytesBase64(bytes), mime, width: picked.width, height: picked.height };
  for (const size of signatureSizes(picked.width, picked.height)) {
    for (const encoding of signatureEncodings(!OPAQUE.has(mime))) {
      const out = await io.draw(picked.uri, size, encoding);
      // its real encoded size, never the size asked for
      if (fitsSignature(base64Size(out.base64))) return { base64: out.base64, mime: encoding.type, width: out.width, height: out.height };
    }
  }
  throw new PictureError(t("signatures.picture.tooLarge"));
}

const owned = (uri: string) => uri.startsWith(Paths.cache.uri);
const drop = (uri: string) => {
  if (!owned(uri)) return;
  try {
    new File(uri).delete();
  } catch {
    // left in the cache, which the system clears
  }
};

const io: PictureIo = {
  size: (uri) => {
    try {
      return new File(uri).size;
    } catch {
      return null;
    }
  },
  read: async (uri) => new Uint8Array(await new File(uri).arrayBuffer()),
  async draw(uri, size, encoding) {
    const context = ImageManipulator.manipulate(uri).resize(size);
    const image = await context.renderAsync();
    try {
      const saved = await image.saveAsync({ base64: true, format: encoding.type === "image/png" ? SaveFormat.PNG : SaveFormat.JPEG, ...(encoding.quality !== undefined ? { compress: encoding.quality } : {}) });
      drop(saved.uri);
      if (!saved.base64) throw new PictureError(t("signatures.picture.failed"));
      return { base64: saved.base64, width: saved.width, height: saved.height };
    } finally {
      image.release();
      context.release();
    }
  },
};

/** One picture from the photo library, ready for a signature; null when none was chosen. */
export async function pickSignaturePicture(): Promise<ReadyPicture | null> {
  // the most compatible form: a HEIC photo comes as a JPEG anyone can open
  const result = await launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: false, quality: 1, exif: false, preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Compatible });
  const asset = result.canceled ? null : result.assets[0];
  if (!asset) return null;
  try {
    return await readyPicture({ uri: asset.uri, mime: asset.mimeType ?? "", width: asset.width, height: asset.height }, io);
  } finally {
    drop(asset.uri);
  }
}

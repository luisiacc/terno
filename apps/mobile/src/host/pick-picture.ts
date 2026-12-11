import { fitsSignature, keptAsIs, signatureEncodings, signatureSizes, type SignatureEncoding } from "@terno/client/signature-image";
import { bytesBase64 } from "@terno/core";
import { t } from "@terno/i18n";
import { File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat, type ImageManipulatorContext, type ImageRef } from "expo-image-manipulator";
import { launchImageLibraryAsync, UIImagePickerPreferredAssetRepresentationMode } from "expo-image-picker";

/**
 * Plan 385 §5: a picture for a signature, from the system's photo picker: images only, one at a time (not the composer's
 * paperclip, which takes videos and several files; Astra's review 4). It's made ready on the phone by the desktop's ladder
 * (`@terno/client/signature-image`): one small enough of a type every reader shows goes as it is; another is drawn again
 * by the system, smaller each try, until its real encoded bytes fit. The picker's and the drawings' copies go after.
 * A 48-megapixel photo is never decoded whole: it's read once, no larger than the ladder's first size, and every size
 * and encoding is drawn from that; each native image is let go whatever happens (Astra's code review, 3).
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
  /** the picture decoded no larger than `bound` on either side (never whole), to draw from */
  open(uri: string, bound: number): Promise<Decoded>;
}

/** A picture decoded once: each size is drawn from it. */
export interface Decoded {
  draw(size: { width: number; height: number }): Promise<Drawn>;
  release(): void;
}

/** One size of it: each encoding is saved from it. */
export interface Drawn {
  /** its base64 */
  encode(encoding: SignatureEncoding): Promise<{ base64: string; width: number; height: number }>;
  release(): void;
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
  const sizes = signatureSizes(picked.width, picked.height);
  const source = await io.open(picked.uri, Math.max(sizes[0]!.width, sizes[0]!.height));
  try {
    for (const size of sizes) {
      const drawn = await source.draw(size);
      try {
        for (const encoding of signatureEncodings(!OPAQUE.has(mime))) {
          const out = await drawn.encode(encoding);
          // its real encoded size, never the size asked for
          if (fitsSignature(base64Size(out.base64))) return { base64: out.base64, mime: encoding.type, width: out.width, height: out.height };
        }
      } finally {
        drawn.release();
      }
    }
  } finally {
    source.release();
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
  async open(uri, bound) {
    // decoded at most `bound` on each side, whichever way the photo turns: the full-sized one is never in memory
    const source = await rendered(ImageManipulator.manipulate(uri, { maxWidth: bound, maxHeight: bound }));
    return {
      async draw(size) {
        const image = await rendered(ImageManipulator.manipulate(source).resize(size));
        return {
          async encode(encoding) {
            const saved = await image.saveAsync({ base64: true, format: encoding.type === "image/png" ? SaveFormat.PNG : SaveFormat.JPEG, ...(encoding.quality !== undefined ? { compress: encoding.quality } : {}) });
            drop(saved.uri);
            if (!saved.base64) throw new PictureError(t("signatures.picture.failed"));
            return { base64: saved.base64, width: saved.width, height: saved.height };
          },
          release: () => image.release(),
        };
      },
      release: () => source.release(),
    };
  },
};

/** a manipulation's image; its context let go whether or not it rendered */
export async function rendered(context: ImageManipulatorContext): Promise<ImageRef> {
  try {
    return await context.renderAsync();
  } finally {
    context.release();
  }
}

/** One picture from the photo library, ready for a signature; null when none was chosen. */
export async function pickSignaturePicture(): Promise<ReadyPicture | null> {
  // the photo as it is: the picker never converts a HEIC one at its full size (that decodes it whole); it's drawn again,
  // as a JPEG or PNG anyone can open, on the bounded path above
  const result = await launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: false, quality: 1, exif: false, preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Current });
  const asset = result.canceled ? null : result.assets[0];
  if (!asset) return null;
  try {
    return await readyPicture({ uri: asset.uri, mime: asset.mimeType ?? "", width: asset.width, height: asset.height }, io);
  } finally {
    drop(asset.uri);
  }
}

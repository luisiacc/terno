import type { FileSource } from "@terno/client/attachment-stage";
import { getDocumentAsync } from "expo-document-picker";
import { File } from "expo-file-system";
import { launchCameraAsync, launchImageLibraryAsync, requestCameraPermissionsAsync, UIImagePickerPreferredAssetRepresentationMode } from "expo-image-picker";

/**
 * Plan 379 §8: what the composer's paperclip offers, from the system's own pickers. The photo library (iOS's picker: no
 * permission asked) and Files hand over copies in the app's cache; the camera asks first. Each pick is read a chunk at a
 * time from its copy (`FileSource`), so an 18 MB video is never held whole, and its copy goes once it's been staged.
 */
export type PickFrom = "photos" | "camera" | "files";

export interface Picked {
  files: PickedFile[];
  /** the camera wasn't allowed: said, with the way to allow it */
  denied?: true;
}

export type PickedFile = FileSource & { release(): void };

/** a file's handle, as the few calls a read by range needs */
export interface ReadHandle {
  offset: number | null;
  readBytes(length: number): Promise<Uint8Array>;
  close(): void;
}

/** A picked file read from its copy by range; `release` deletes the copy (quietly: the cache is the system's to clear) */
export function pickedFile(entry: { uri: string; name: string; mime: string; size: number }, io: { open(uri: string): ReadHandle; remove(uri: string): void }): PickedFile {
  return {
    name: entry.name,
    mime: entry.mime,
    size: entry.size,
    async slice(start, end) {
      const handle = io.open(entry.uri);
      try {
        handle.offset = start;
        return await handle.readBytes(end - start);
      } finally {
        handle.close();
      }
    },
    release() {
      try {
        io.remove(entry.uri);
      } catch {
        // left in the cache, which the system clears
      }
    },
  };
}

/** The last part of a URI, as a file's name; a camera photo has none of its own */
export function nameOf(given: string | null | undefined, uri: string, now: Date): string {
  if (given) return given;
  const last = decodeURIComponent(uri.split("/").pop() ?? "");
  if (last && /\.[a-z0-9]+$/i.test(last)) return last;
  const pad = (n: number) => String(n).padStart(2, "0");
  // i18n-ignore: a file name, the same in every language (as the camera's own IMG_ names)
  return `Photo ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}.jpg`;
}

const io = {
  open: (uri: string): ReadHandle => new File(uri).open(),
  remove: (uri: string) => new File(uri).delete(),
};
const sizeOf = (uri: string, known: number | null | undefined) => known ?? new File(uri).size ?? 0;

export async function pickFiles(from: PickFrom): Promise<Picked> {
  const now = new Date();
  if (from === "files") {
    const result = await getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    if (result.canceled) return { files: [] };
    return { files: result.assets.map((a) => pickedFile({ uri: a.uri, name: nameOf(a.name, a.uri, now), mime: a.mimeType ?? "", size: sizeOf(a.uri, a.size) }, io)) };
  }
  if (from === "camera" && !(await requestCameraPermissionsAsync()).granted) return { files: [], denied: true };
  // the most compatible form: a HEIC photo comes as a JPEG anyone can open
  const options = { mediaTypes: ["images", "videos"] as ("images" | "videos")[], quality: 1, exif: false, preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Compatible };
  const result = from === "camera" ? await launchCameraAsync({ ...options, mediaTypes: ["images"] }) : await launchImageLibraryAsync({ ...options, allowsMultipleSelection: true, selectionLimit: 0 });
  if (result.canceled) return { files: [] };
  return { files: result.assets.map((a) => pickedFile({ uri: a.uri, name: nameOf(a.fileName, a.uri, now), mime: a.mimeType ?? "", size: sizeOf(a.uri, a.fileSize) }, io)) };
}

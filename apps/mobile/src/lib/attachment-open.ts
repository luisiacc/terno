import { joinBytes, readAttachment } from "@terno/client/attachment-bytes";
import type { RpcLike } from "@terno/client/rpc";
import { attachmentFilename, type AttachmentRef } from "@terno/core";
import { Directory, File, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import { Platform } from "react-native";

/**
 * Plan 397 §3: an attachment opens in place in iOS's Quick Look (`File.preview`, inside the app), else the share sheet,
 * where the user picks the app. Android always shares: its preview hands the file to any app claiming the sender's
 * type (Astra's review of step 3, 4). Its bytes are read from the engine into a cache folder, named by
 * `attachmentFilename`; one file is kept at a time (the last opened), the folder emptied before each open and at launch.
 */
const folder = () => new Directory(Paths.cache, "opened");

export function clearOpenedAttachments(): void {
  try {
    const dir = folder();
    if (dir.exists) dir.delete();
  } catch {
    // (a folder that can't go now goes at the next launch)
  }
}

/** How a file opens on this system: in place (iOS's Quick Look) or through the share sheet */
export function howToOpen(os: string): "preview" | "share" {
  return os === "ios" ? "preview" : "share";
}

export async function openAttachment(rpc: RpcLike, accountId: number, ref: AttachmentRef): Promise<void> {
  const bytes = joinBytes(await readAttachment(rpc, accountId, ref));
  clearOpenedAttachments();
  const dir = new Directory(folder(), ref.assetId);
  const name = attachmentFilename(ref.filename);
  try {
    dir.create({ intermediates: true, idempotent: true });
    const file = new File(dir, name);
    file.write(bytes);
    const options = { mimeType: ref.mime };
    if (howToOpen(Platform.OS) === "preview" && (await File.canPreview(file, options))) return await File.preview(file, { ...options, title: name });
    if (await isAvailableAsync()) await shareAsync(file.uri, { mimeType: ref.mime, dialogTitle: name });
  } catch (e) {
    clearOpenedAttachments();
    throw e;
  }
}

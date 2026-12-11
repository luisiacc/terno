import { joinBytes, readAttachment } from "@terno/client/attachment-bytes";
import type { RpcLike } from "@terno/client/rpc";
import { attachmentFilename, type AttachmentRef } from "@terno/core";
import { Directory, File, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";

/**
 * Plan 377 §3: an attachment opens in place, iOS's Quick Look or Android's viewer (`File.preview`), else the share
 * sheet: its bytes read from the engine into a cache folder, named by `attachmentFilename`, each in a folder of its own
 * (two files may share a name). The folder is emptied at launch (`clearOpenedAttachments`).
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

export async function openAttachment(rpc: RpcLike, accountId: number, ref: AttachmentRef): Promise<void> {
  const bytes = joinBytes(await readAttachment(rpc, accountId, ref));
  const dir = new Directory(folder(), ref.assetId);
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, attachmentFilename(ref.filename));
  file.write(bytes);
  const options = { mimeType: ref.mime };
  if (await File.canPreview(file, options)) return File.preview(file, { ...options, title: attachmentFilename(ref.filename) });
  if (await isAvailableAsync()) await shareAsync(file.uri, { mimeType: ref.mime, dialogTitle: attachmentFilename(ref.filename) });
}

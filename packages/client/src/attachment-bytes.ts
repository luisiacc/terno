import { base64Bytes, MAX_ATTACHMENT_BYTES, type AttachmentRef } from "@terno/core";
import { t } from "@terno/i18n";
import type { RpcLike } from "./rpc";

/**
 * A kept file's bytes, as every host reads one (`attachments.info`, then `attachments.read` a chunk at a time): only the
 * file the message names, of the size it says, never past the cap. Chunks, as they came: a host makes them a Blob, a
 * file or one array.
 */
export async function readAttachment(rpc: RpcLike, accountId: number, ref: AttachmentRef): Promise<Uint8Array<ArrayBuffer>[]> {
  const info = await rpc.call("attachments.info", { accountId, assetId: ref.assetId });
  if (info.size !== ref.size || info.mime !== ref.mime || info.filename !== ref.filename || info.size > MAX_ATTACHMENT_BYTES) throw new Error(t("attachments.unavailable"));
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (let index = 0; size < ref.size; index++) {
    const { dataBase64 } = await rpc.call("attachments.read", { accountId, assetId: ref.assetId, index });
    if (dataBase64 === null) throw new Error(t("attachments.unavailable"));
    const bytes = base64Bytes(dataBase64);
    if (!bytes.length || size + bytes.length > ref.size) throw new Error(t("attachments.unavailable"));
    chunks.push(new Uint8Array(bytes));
    size += bytes.length;
  }
  return chunks;
}

/** Chunks as one array */
export function joinBytes(chunks: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

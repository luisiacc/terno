import type { AttachmentInfo } from "@terno/core";
import { resolveCidSources, type InlineData } from "@terno/client/cid";
import { attachmentBlob } from "./attachments";

export { inlineRaster } from "@terno/client/cid";

/** Only this message's unambiguous CIDs; inert DOM replacement never expands the remote policy. */
export async function resolveCidHtml(html: string, accountId: number, attachments: AttachmentInfo[], current: () => boolean): Promise<string> {
  return resolve(html, accountId, attachments, current, () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

async function resolve(html: string, accountId: number, attachments: AttachmentInfo[], current: () => boolean, yieldTo: () => Promise<void>): Promise<string> {
  const template = document.createElement("template");
  template.innerHTML = html;
  const imgs = [...template.content.querySelectorAll("img")].filter((img) => /^cid:/i.test(img.getAttribute("src") ?? ""));
  const srcs = imgs.map((img) => img.getAttribute("src")!);
  for (const img of imgs) img.removeAttribute("src");
  const read = async (part: AttachmentInfo & { assetId: string }) => new Uint8Array(await (await attachmentBlob(accountId, part)).arrayBuffer());
  const data = await resolveCidSources(srcs, attachments, read, current, yieldTo);
  if (!data) return html;
  const replacements = new Map<string, InlineData>();
  const nonce = crypto.randomUUID();
  imgs.forEach((img, i) => {
    const d = data[i];
    if (!d) return;
    const marker = `terno-cid:${nonce}:${replacements.size}`;
    replacements.set(marker, d);
    img.setAttribute("src", marker);
  });
  if (!current()) return html;
  // Serialize only small placeholders: DOM serializers can rescan/escape a whole data URL in one task.
  const serialized = template.innerHTML;
  if (!replacements.size) return serialized;
  const output: string[] = [];
  let cursor = 0;
  for (const [marker, data] of replacements) {
    const index = serialized.indexOf(marker, cursor);
    output.push(serialized.slice(cursor, index), ...data.parts);
    cursor = index + marker.length;
    await yieldTo();
    if (!current()) return html;
  }
  output.push(serialized.slice(cursor));
  return output.join("");
}

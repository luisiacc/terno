import { MAX_ATTACHMENT_COUNT, MAX_MIME_BYTES } from "@terno/core";
import { fileTooLarge } from "@terno/client/attachment-stage";
import { formatList, t } from "@terno/i18n";
import type { DesktopClipboardFiles } from "~/desktop";
import { snack } from "./snack";

/**
 * Plan 468: the files of a Finder copy the user pasted, read by the desktop app's main. Chromium hands the page only
 * the first of them, or, when it can't read them, their names as text and their icon. Null when there's no desktop
 * bridge or the paste holds no files: the page's own paste decides, as before. Asked within the paste event (main
 * answers only for a paste the user just made). Folders, files mail can't carry and files that can't be read are left
 * out, and said.
 */
export function clipboardFiles(): Promise<File[]> | null {
  const bridge = typeof window !== "undefined" ? window.ternoDesktop?.clipboardFiles : undefined;
  if (!bridge) return null;
  let listing: unknown;
  try { listing = bridge.list(); } catch { return null; }
  const l = (listing ?? {}) as { snapshot?: unknown; files?: unknown; error?: unknown; count?: unknown };
  // files on the clipboard Terno couldn't list: never their names typed instead
  if (l.error === "too-many") return said(t("compose.paste.tooMany", { count: Number(l.count) || 0, max: MAX_ATTACHMENT_COUNT }));
  if (l.error) return said(t("compose.paste.listFailed"));
  if (typeof l.snapshot !== "number" || !Array.isArray(l.files) || !l.files.length) return null;
  return readAll(bridge, l.snapshot, l.files.map((f) => String((f as { name?: unknown })?.name ?? "")));
}

/** what a paste reads into memory at most (pictures included, before they are scaled down) */
const MAX_READ_BYTES = 4 * MAX_MIME_BYTES;

const said = (message: string): Promise<File[]> => {
  snack.error(message);
  return Promise.resolve([]);
};

async function readAll(bridge: DesktopClipboardFiles, snapshot: number, names: string[]): Promise<File[]> {
  const files: File[] = [];
  const left = { folder: [] as string[], gone: [] as string[], denied: [] as string[], failed: [] as string[] };
  const huge: string[] = [];
  let total = 0, kept = 0;
  // one at a time, and no further than a message can carry: a copy of many files never fills the window's memory.
  // Pictures count only towards that memory: a photo too big for the text is scaled down before the draft's own
  // budget is checked (Codex review: three phone photos paste, as they did when the page read them)
  for (const [i, name] of names.entries()) {
    const r = await bridge.read(snapshot, i).catch(() => null);
    if (!r) left.failed.push(name);
    else if (r.status === "ok") {
      total += r.bytes.byteLength;
      if (!r.type.startsWith("image/")) kept += r.bytes.byteLength;
      if (kept > MAX_MIME_BYTES || total > MAX_READ_BYTES) return said(t("attachments.tooLarge"));
      files.push(new File([r.bytes], r.name, { type: r.type }));
    } else if (r.status === "too-large") huge.push(fileTooLarge([{ name: r.name, size: r.size }])!);
    else left[r.status].push(r.name);
  }
  const each = (names: string[]) => ({ names: formatList(names), count: names.length });
  const message = [
    ...huge,
    left.folder.length ? t("compose.paste.folders", each(left.folder)) : null,
    left.gone.length ? t("compose.paste.gone", each(left.gone)) : null,
    left.denied.length ? t("compose.paste.denied", { names: formatList(left.denied) }) : null,
    left.failed.length ? t("compose.paste.failed", each(left.failed)) : null,
  ].filter(Boolean).join(" ");
  if (message) snack.error(message);
  return files;
}

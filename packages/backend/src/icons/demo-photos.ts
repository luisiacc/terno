/**
 * Plan 328 §4: the written demo mailbox's faces as a Contacts source, so its people's pictures go through the same path
 * as a real Mac's (the same lines, the same checks, the same memory-only store). Each `<address>.jpg` in the folder is
 * one contact with that one address. Access is always granted (it's the demo's own folder), and nothing changes it while
 * Terno runs, so there is nothing to watch. A missing or empty folder is "no faces".
 */
import type { ContactsAccess } from "@terno/core/rpc";
import type { ContactPhotoSource } from "./contact-photos";

/** The faces' folder, read by the host (Node's fs on the desktop). */
export interface FaceFiles {
  /** the folder's file names; empty when it's missing */
  list(): Promise<string[]>;
  read(name: string): Promise<Uint8Array | null>;
}

const FACE = /^([^/\\\s]+@[^/\\\s]+)\.(jpe?g|png)$/i;
/** lines handed over at once */
const BATCH = 25;

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export class DemoContactPhotos implements ContactPhotoSource {
  constructor(private readonly files: FaceFiles) {}

  async status(): Promise<ContactsAccess> {
    return "authorized";
  }

  async request(): Promise<ContactsAccess> {
    return "authorized";
  }

  async list(each: (lines: string[]) => Promise<void>, signal: AbortSignal): Promise<void> {
    const names = (await this.files.list()).filter((n) => FACE.test(n)).sort();
    let lines: string[] = [];
    for (const name of names) {
      signal.throwIfAborted();
      const bytes = await this.files.read(name);
      if (!bytes) continue;
      lines.push(JSON.stringify({ emails: [FACE.exec(name)![1]!], image: base64(bytes) }));
      if (lines.length === BATCH) {
        await each(lines);
        lines = [];
      }
    }
    if (lines.length) await each(lines);
  }

  watch(): () => void {
    return () => {};
  }
}

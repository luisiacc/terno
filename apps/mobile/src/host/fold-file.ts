import { File, Paths } from "expo-file-system";
import { fileUrl, pathOf } from "./expo";

const documents = () => pathOf(Paths.document.uri);

/** each write after the last, in tap order: an open's write never lands after the fold that followed it */
let last: Promise<void> = Promise.resolve();

/**
 * Plan 385 §1: whether Mailboxes' Show more was left open (`mailboxes.json`), this device's choice for both mailboxes and
 * never synced. Folded is the file's absence; one that can't be read is folded.
 */
export const phoneFoldFile = {
  read(): boolean {
    try {
      const f = new File(fileUrl(`${documents()}/mailboxes.json`));
      return f.exists && (JSON.parse(f.textSync()) as { more?: unknown } | null)?.more === true;
    } catch {
      return false;
    }
  },
  /** never rejects (it's called and left): a file or a path that fails is remembered for this run only */
  write(more: boolean): Promise<void> {
    last = last.then(async () => {
      try {
        const f = new File(fileUrl(`${documents()}/mailboxes.json`));
        if (!more) {
          if (f.exists) f.delete();
        } else await f.write(JSON.stringify({ more: true }));
      } catch {
        // remembered for this run only
      }
    });
    return last;
  },
};

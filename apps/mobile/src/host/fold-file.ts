import { File, Paths } from "expo-file-system";
import { fileUrl, pathOf } from "./expo";

const documents = () => pathOf(Paths.document.uri);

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
  async write(more: boolean): Promise<void> {
    const f = new File(fileUrl(`${documents()}/mailboxes.json`));
    try {
      if (!more) {
        if (f.exists) f.delete();
      } else await f.write(JSON.stringify({ more: true }));
    } catch {
      // remembered for this run only
    }
  },
};

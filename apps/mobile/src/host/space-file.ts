import { File, Paths } from "expo-file-system";
import { fileUrl, pathOf } from "./expo";
import type { Which } from "./mailbox";

const documents = () => pathOf(Paths.document.uri);

/**
 * Plan 382 §6 (Neon's review, 4): the space each mailbox was left in (`<mailbox>/space.json`), so yours and the sample
 * mail keep their own; none (every account) is the file's absence. One that can't be read is every account.
 */
export const phoneSpaceFile = {
  read(which: Which): string | null {
    try {
      const f = new File(fileUrl(`${documents()}/${which}/space.json`));
      if (!f.exists) return null;
      const id = (JSON.parse(f.textSync()) as { space?: unknown }).space;
      return typeof id === "string" && id.length <= 100 ? id : null;
    } catch {
      return null;
    }
  },
  async write(which: Which, id: string | null): Promise<void> {
    const f = new File(fileUrl(`${documents()}/${which}/space.json`));
    try {
      if (id === null) {
        if (f.exists) f.delete();
      } else await f.write(JSON.stringify({ space: id }));
    } catch {
      // remembered for this run only
    }
  },
};

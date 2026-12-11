import { File, Paths } from "expo-file-system";
import { askRecordOf, type AskRecord } from "../lib/notify-ask";
import { fileUrl, pathOf } from "./expo";

/** Plan 381 §5: whether this phone was offered notifications, in the app's own Documents (never synced: it's this phone's) */
const file = () => new File(fileUrl(`${pathOf(Paths.document.uri)}/notify.json`));

export const notifyRecord = {
  read(): AskRecord {
    try {
      const f = file();
      return askRecordOf(f.exists ? f.textSync() : null);
    } catch {
      return askRecordOf(null);
    }
  },
  /** one that can't be written asks again next launch, at most: never a failure the person sees */
  write(record: AskRecord): void {
    try {
      file().write(JSON.stringify(record));
    } catch {
      // asked again on a later launch, within the offers' limit's spirit
    }
  },
};

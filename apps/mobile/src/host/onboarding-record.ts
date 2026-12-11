import { File, Paths } from "expo-file-system";
import { onboardingRecordOf, type OnboardingRecord } from "../lib/onboarding";
import { fileUrl, pathOf } from "./expo";

/** Plan 386: whether this phone saw the intro, in the app's own Documents (never synced: it's this phone's), as notify.json */
const documents = () => pathOf(Paths.document.uri);
const file = () => new File(fileUrl(`${documents()}/onboarding.json`));

export const onboardingRecord = {
  read(): OnboardingRecord {
    try {
      const f = file();
      return onboardingRecordOf(f.exists ? f.textSync() : null);
    } catch {
      return onboardingRecordOf(null);
    }
  },
  /** one that can't be written shows the intro again next launch, at most: never a failure the person sees */
  write(record: OnboardingRecord): void {
    try {
      file().write(JSON.stringify(record));
    } catch {
      // the intro again on a later launch
    }
  },
  /** an install from before the record that opened the sample mail (its database is there): it's been past Welcome */
  sampleKept(): boolean {
    try {
      return new File(fileUrl(`${documents()}/demo/terno.db`)).exists;
    } catch {
      return false;
    }
  },
};

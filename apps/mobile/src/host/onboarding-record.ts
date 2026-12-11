import { File, Paths } from "expo-file-system";
import { onboardingRecordOf, type OnboardingRecord } from "../lib/onboarding";
import { fileUrl, pathOf } from "./expo";

/** Plan 386: whether this phone saw the intro, in the app's own Documents (never synced: it's this phone's), as notify.json */
const documents = () => pathOf(Paths.document.uri);
const file = () => new File(fileUrl(`${documents()}/onboarding.json`));

/** read once a launch; what's noted is held here too, so a file that can't be written still counts for this launch */
let held: OnboardingRecord | null = null;

export const onboardingRecord = {
  read(): OnboardingRecord {
    if (held) return held;
    try {
      const f = file();
      held = onboardingRecordOf(f.exists ? f.textSync() : null);
    } catch {
      held = onboardingRecordOf(null);
    }
    return held;
  },
  /**
   * What's new, kept with the rest; written only when it changes something. One that can't be written shows the intro
   * again next launch, at most: never a failure the person sees.
   */
  note(change: Partial<OnboardingRecord>): void {
    const now = onboardingRecord.read();
    const next = { ...now, ...change };
    if ((Object.keys(next) as (keyof OnboardingRecord)[]).every((k) => next[k] === now[k])) return;
    held = next;
    try {
      file().write(JSON.stringify(next));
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

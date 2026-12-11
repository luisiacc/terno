import type { MockDataset } from "@terno/mock-data";

/** The phone's demo mailbox as the build writes it (scripts/demo-dataset.ts) and a first launch seeds it (seed.ts). */
export interface DemoCorpus {
  version: 1;
  /** the morning the corpus was written for: its dates are moved from this day to the device's */
  taken: number;
  rule: { name: string; from: string; category: string };
  learningSender: string;
  revision?: string;
  dataset: MockDataset;
}

/**
 * Friday 23 October 2026, 08:40 in London (07:40 UTC, British Summer Time): the morning after the corpus's newest mail
 * (15:30 UTC on the 22nd, plan 292 §10).
 */
export const CORPUS_TAKEN = Date.UTC(2026, 9, 23, 7, 40);

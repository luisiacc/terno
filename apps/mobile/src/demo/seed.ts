import { demoSeedProblem, seedCorpusDemo } from "@terno/backend/demo";
import type { MockDataset } from "@terno/mock-data";
import type { MailStore } from "@terno/store";
import { gunzipSync, strFromU8 } from "fflate";
import type { DemoCorpus } from "./corpus-format";
import { daysFromCorpus, moveMs } from "./days";

/** The corpus as the build wrote it (src/demo/corpus.ts: gzipped JSON in base64), read only on a first launch. */
export function readCorpus(gz: string): DemoCorpus {
  const binary = atob(gz);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const corpus = JSON.parse(strFromU8(gunzipSync(bytes))) as DemoCorpus;
  if (corpus.version !== 1) throw new Error(`demo corpus version ${String(corpus.version)} isn't this app's`);
  return corpus;
}

/** Its mail moved from the corpus's morning to `now`'s day, each message at its London wall clock (days.ts). */
export function movedDataset(corpus: DemoCorpus, now: number): MockDataset {
  const days = daysFromCorpus(corpus.taken, now);
  return { ...corpus.dataset, messages: corpus.dataset.messages.map((m) => ({ ...m, date: moveMs(m.date, days) })) };
}

/**
 * Plan 376 §5: the phone's demo mailbox on the engine, on a first launch only (`seedDemo` seeds nothing into a mailbox
 * with accounts, and the corpus isn't read then). The written corpus, trimmed (scripts/demo-dataset.ts), is moved to
 * today, then seeded with "What matters" written as the build checked it (`seedCorpusDemo`), its days counted from today.
 */
export function seedPhoneDemo(backend: Parameters<typeof seedCorpusDemo>[0], corpus: () => DemoCorpus, now: number): Promise<boolean> {
  return seedCorpusDemo(
    backend,
    () => {
      const c = corpus();
      return { dataset: movedDataset(c, now), rule: c.rule, learningSender: c.learningSender, revision: c.revision };
    },
    now,
  );
}

/** A demo whose first seed stopped part way (the app ended mid-seed): the engine makes it again (Astra's review of step 4, 1). */
export const demoSeedStopped = async (store: MailStore): Promise<boolean> => (await demoSeedProblem(store)) !== null;

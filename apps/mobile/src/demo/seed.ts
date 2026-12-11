import { countAsChecked, DEMO_FEED_SETTINGS, fillDemoFeed, seedDemo } from "@terno/backend/demo";
import type { BackendCore } from "@terno/backend/portable";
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
 * today; AI is the offline demo model, and the mailbox counts as checked, so no model reads it; then "What matters" is
 * written as the build checked it (`fillDemoFeed`), its days counted from today.
 */
export async function seedPhoneDemo(store: MailStore, backend: BackendCore, corpus: () => DemoCorpus, now: number): Promise<boolean> {
  if ((await store.accounts.list()).length > 0) return false;
  const c = corpus();
  const dataset = movedDataset(c, now);
  if (!(await seedDemo(store, { now, mailbox: () => ({ dataset, rule: c.rule, learningSender: c.learningSender, revision: c.revision }) }))) return false;
  for (const patch of DEMO_FEED_SETTINGS) await backend.settingsCommands.update(patch);
  await countAsChecked(store, now);
  await fillDemoFeed(backend, now);
  return true;
}

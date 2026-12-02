import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { DemoMailbox, FaceFiles } from "@terno/backend";
import { demoCorpusDataset } from "@terno/mock-data";
import { readCorpusSources } from "@terno/mock-data/corpus-node";

/** Plan 292: the variable `dev.mjs --demo` and `--demo-ai` set to the written demo mailbox's folder. */
export const DEMO_CORPUS_ENV = "TERNO_DEMO_CORPUS";

/**
 * The written demo mailbox's folder, out of main's environment before anything is spawned, so no child inherits it.
 * Only with the demo mailbox in an unpackaged build (revision 1): a packaged app seeds the generated mailbox whatever
 * its environment says.
 */
export function takeDemoCorpus(env: Record<string, string | undefined>, demo: boolean, packaged: boolean): string | null {
  const dir = env[DEMO_CORPUS_ENV];
  delete env[DEMO_CORPUS_ENV];
  return demo && !packaged && dir ? dir : null;
}

/** Reads the corpus (as data, once, when an empty demo profile is seeded) and builds the mailbox `seedDemo` takes. */
export function readDemoCorpus(dir: string): DemoMailbox {
  const { sources, manifest, revision } = readCorpusSources(dir);
  if (!manifest) throw new Error(`${dir} has no demo.json: the corpus isn't complete`);
  return { dataset: demoCorpusDataset(sources), rule: manifest.rule, learningSender: manifest.learningSender, revision };
}

/**
 * Plan 328 §4: the written demo mailbox's faces' folder, `faces/<address>.jpg` beside its sources, for the demo mailbox
 * of a dev build (main's bundle sits in apps/desktop/dist). Whether it's used is the profile's to say (its recorded
 * edition, revision 11), not this path's; a packaged app has none.
 */
export function demoFacesDir(mainDir: string, demo: boolean, packaged: boolean): string | null {
  return demo && !packaged ? join(mainDir, "..", "..", "..", "packages/mock-data/demo-corpus/faces") : null;
}

/** The faces' folder as the backend's demo source reads it: a missing folder is no faces. */
export function faceFiles(dir: string): FaceFiles {
  return {
    list: async () => readdir(dir).catch(() => []),
    read: async (name) => readFile(join(dir, name)).catch(() => null),
  };
}

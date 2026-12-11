import { createMemoryTransportPair, type Transport } from "@terno/core/rpc";
import { mobileRegistry } from "@terno/mail/mobile";
import { Directory, Paths } from "expo-file-system";
import { AppState, Linking, Platform } from "react-native";
import { DEMO_CORPUS_GZ } from "../demo/corpus";
import { demoSeedStopped, readCorpus, seedPhoneDemo } from "../demo/seed";
import { mobileCipher } from "./cipher";
import { startEngine, type Engine, type EngineOptions } from "./engine";
import { expoFileSystem, fileUrl, mobilePlatform, pathOf, secureKeyStore, systemAuthBrowser } from "./expo";
import { phoneClients } from "./oauth-clients";
import { signInSheet } from "./sign-in-sheet";
import { TernoSqlite } from "terno-sqlite";
import { jsiSqliteDriver } from "./sqlite-driver";
import { phoneBodyPreparation, phoneIncomingProcessor, phoneSigningWorker } from "./worker-port";
import { openWorklet } from "./worklets";
import app from "../../app.json";

/** Where the engine is: opening (the screens' calls wait for it), ready, or failed (the screens give way to a retry). */
export type EngineState = { kind: "opening" } | { kind: "ready" } | { kind: "failed" };

let state: EngineState = { kind: "opening" };
const listeners = new Set<() => void>();
const set = (next: EngineState) => {
  state = next;
  for (const l of listeners) l();
};

/** The engine's state, for `useSyncExternalStore` */
export const engineState = {
  get: (): EngineState => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/**
 * Plan 376 step 5: the engine's work off the JS thread, each on a worklet runtime made when first needed. Body preparation
 * and signing keep theirs for the app's life (a runtime can't be ended), so there's one of each for every engine opened.
 */
const workers = { bodyPreparation: phoneBodyPreparation(openWorklet), signingWorker: phoneSigningWorker(openWorklet) };

/** The phone's engine as the app runs it: its mailbox in the app's own Documents, the demo account on a first launch. */
function phoneOptions(): EngineOptions {
  const dir = `${pathOf(Paths.document.uri)}/terno`;
  expoFileSystem().makeDirectory(dir);
  return {
    driver: jsiSqliteDriver(TernoSqlite, workers.bodyPreparation),
    path: `${dir}/terno.db`,
    platform: mobilePlatform(),
    cipher: () => mobileCipher(secureKeyStore),
    // plan 379 §4, §5: iOS's sign-in sheet on the build's own public clients
    providers: mobileRegistry({ receiver: signInSheet(systemAuthBrowser, { os: Platform.OS, bundleId: app.expo.ios.bundleIdentifier }) }),
    oauth: phoneClients(app.expo.extra?.oauth),
    // the sign-in itself is the sheet's; this is the browser for anything else the backend opens
    openExternal: async (url) => {
      await Linking.openURL(url);
    },
    version: app.expo.version,
    demoAi: true,
    incomingProcessor: () => phoneIncomingProcessor(openWorklet),
    signingWorker: workers.signingWorker,
    seed: (_store, backend) => seedPhoneDemo(backend, () => readCorpus(DEMO_CORPUS_GZ), Date.now()),
    // a first seed the app ended part way: the folder holds only that mailbox and its caches, never anything of the person's
    stale: demoSeedStopped,
    discard() {
      new Directory(fileUrl(dir)).delete();
      expoFileSystem().makeDirectory(dir);
    },
    onForeground(wake) {
      const sub = AppState.addEventListener("change", (s) => s === "active" && wake());
      return () => sub.remove();
    },
    log: (level, message, extra) => {
      if (__DEV__) console[level === "info" ? "log" : level](`[engine] ${message}`, extra ?? "");
    },
  };
}

let opening: Promise<Engine> | null = null;

/**
 * Plan 376 §4: the phone's one connection, to its engine (plan 375 §1's one call, now the real one). The client gets its
 * end at once (`attach`); the screens wait for `ready` before they ask anything, so no call's deadline runs while the
 * engine opens (a first launch seeds the demo first). A failed open, its options included (a folder that can't be made),
 * closes that end, so anything asked fails at once, and `retry` opens again on a new one; a retry while it's opening or
 * open does nothing.
 */
export function openEngine(attach: (transport: Transport) => void): void {
  if (opening) return;
  const [clientSide, serverSide] = createMemoryTransportPair();
  attach(clientSide);
  set({ kind: "opening" });
  const started = (async () => startEngine(phoneOptions(), serverSide))();
  opening = started;
  started.then(
    () => set({ kind: "ready" }),
    (error: unknown) => {
      // startEngine closes it on its own failures; not when building its options failed (Astra's review of step 4, 2)
      serverSide.close();
      opening = null;
      console.error("[engine] didn't open", error);
      set({ kind: "failed" });
    },
  );
}

import { createMemoryTransportPair, type Transport } from "@terno/core/rpc";
import { mobileRegistry } from "@terno/mail/mobile";
import { Paths } from "expo-file-system";
import { AppState } from "react-native";
import { DEMO_CORPUS_GZ } from "../demo/corpus";
import { readCorpus, seedPhoneDemo } from "../demo/seed";
import { mobileCipher } from "./cipher";
import { startEngine, type Engine, type EngineOptions } from "./engine";
import { expoFileSystem, mobilePlatform, pathOf, secureKeyStore } from "./expo";
import { TernoSqlite } from "terno-sqlite";
import { jsiSqliteDriver } from "./sqlite-driver";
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

/** The phone's engine as the app runs it: its mailbox in the app's own Documents, the demo account on a first launch. */
function phoneOptions(): EngineOptions {
  const dir = `${pathOf(Paths.document.uri)}/terno`;
  expoFileSystem().makeDirectory(dir);
  return {
    driver: jsiSqliteDriver(TernoSqlite),
    path: `${dir}/terno.db`,
    platform: mobilePlatform(),
    cipher: () => mobileCipher(secureKeyStore),
    // signing in comes with plan 370 Stage 3; the demo account needs no sheet
    providers: mobileRegistry({ receiver: async () => { throw new Error("Signing in isn't on the phone yet"); } }),
    version: app.expo.version,
    demoAi: true,
    seed: (store, backend) => seedPhoneDemo(store, backend, () => readCorpus(DEMO_CORPUS_GZ), Date.now()),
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
 * Plan 376 §4: the phone's one connection, to its engine (plan 375 §1's one call, now the real one). The screens get their
 * end at once (`attach`): what they ask while the engine opens is held for it. A failed open closes that end, so their
 * calls fail at once, and `retry` opens again on a new one; a retry while it's opening or open does nothing.
 */
export function openEngine(attach: (transport: Transport) => void): void {
  if (opening) return;
  const [clientSide, serverSide] = createMemoryTransportPair();
  attach(clientSide);
  set({ kind: "opening" });
  opening = startEngine(phoneOptions(), serverSide);
  opening.then(
    () => set({ kind: "ready" }),
    (error: unknown) => {
      opening = null;
      console.error("[engine] didn't open", error);
      set({ kind: "failed" });
    },
  );
}

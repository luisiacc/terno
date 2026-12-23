import type { BackendCore } from "@terno/backend/portable";
import type { Transport } from "@terno/core/rpc";
import { mobileRegistry } from "@terno/mail/mobile";
import type { MailStore } from "@terno/store";
import { Directory, File, Paths } from "expo-file-system";
import { AppState, Linking, Platform } from "react-native";
import { DEMO_CORPUS_GZ } from "../demo/corpus";
import { demoSeedStopped, readCorpus, seedPhoneDemo } from "../demo/seed";
import * as Device from "expo-device";
import * as Network from "expo-network";
import { mobileCipher } from "./cipher";
import { phoneCloud } from "./cloud";
import { startEngine, type Engine, type EngineOptions } from "./engine";
import { whichOf, type Which } from "./mailbox";
import { expoFileSystem, fileUrl, mobilePlatform, pathOf, secureKeyStore, systemAuthBrowser } from "./expo";
import { phoneClients } from "./oauth-clients";
import { storeNames } from "./notices";
import { notices, phoneNotices, watchPhone } from "./phone-notices";
import { signInSheet } from "./sign-in-sheet";
import { TernoSqlite } from "terno-sqlite";
import { jsiSqliteDriver } from "./sqlite-driver";
import { ternoSocket } from "../../modules/terno-socket";
import { phoneIconTransport } from "./icon-transport";
import { nativeMailSockets } from "./mail-socket";
import { phoneBodyPreparation, phoneIncomingProcessor, phoneSigningWorker } from "./worker-port";
import { openWorklet } from "./worklets";
import app from "../../app.json";

/** plan 381 §4: yours' notifications, each naming its message through the mailbox's store; none without the module */
const attention = notices;
const phoneAttentionHost: EngineOptions["attention"] = attention ? (store) => attention.host(storeNames(store)) : undefined;

/**
 * Plan 376 step 5: the engine's work off the JS thread, each on a worklet runtime made when first needed. Body preparation
 * and signing keep theirs for the app's life (a runtime can't be ended), so there's one of each for every engine opened.
 */
const workers = { bodyPreparation: phoneBodyPreparation(openWorklet), signingWorker: phoneSigningWorker(openWorklet) };

const documents = () => pathOf(Paths.document.uri);
const folderOf = (which: Which) => `${documents()}/${which}`;

/**
 * The phone's engine for one of its mailboxes (plan 379 §1), in the app's own Documents: `mail/` is yours, `demo/` the
 * sample mail. Only the sample mail is seeded, offers the offline demo model, and is thrown away when its first seed
 * stopped part way (Neon on plan 379, 7): nothing of the person's is ever in it.
 */
function phoneOptions(which: Which): EngineOptions {
  const dir = folderOf(which);
  expoFileSystem().makeDirectory(dir);
  const demo = which === "demo";
  return {
    driver: jsiSqliteDriver(TernoSqlite, workers.bodyPreparation),
    path: `${dir}/terno.db`,
    platform: mobilePlatform(),
    cipher: () => mobileCipher(secureKeyStore),
    // plan 379 §4, §5: iOS's sign-in sheet on the build's own public clients; Android's Custom Tab on its signature (plan 384 §5)
    providers: mobileRegistry({
      receiver: signInSheet(systemAuthBrowser, { os: Platform.OS, bundleId: app.expo.ios.bundleIdentifier, androidPackage: app.expo.android.package, androidSignatureHash: app.expo.extra?.oauth?.androidSignatureHash ?? null }),
      // plan 387: IMAP and SMTP on the app's TLS sockets (a build from before the module has none)
      ...(ternoSocket && { mailSockets: nativeMailSockets(ternoSocket) }),
    }),
    imap: ternoSocket !== null,
    // plan 445: website icons over the same module's checked connections (none in a build from before it)
    iconTransport: phoneIconTransport(ternoSocket),
    // only yours connects accounts: the sample mail has no clients to sign in with (Astra's plan 379 review)
    ...(!demo && { oauth: phoneClients(app.expo.extra?.oauth) }),
    // plan 380 §1: Pro's server, yours only (the sample mail never sells or reaches it, chooseCloud's rule)
    watchPhone: demo ? undefined : watchPhone,
    ...(!demo && phoneNotices && { phoneNotices }),
    cloud: phoneCloud(app.expo.extra?.cloud, demo),
    // the model ("iPhone 16 Pro"): iOS gives an app the phone's own name only with an entitlement Apple grants rarely
    deviceName: Device.modelName ?? Device.deviceName ?? undefined,
    // the sign-in itself is the sheet's; this is the browser for anything else the backend opens
    openExternal: async (url) => {
      await Linking.openURL(url);
    },
    version: app.expo.version,
    demoAi: demo,
    incomingProcessor: () => phoneIncomingProcessor(openWorklet),
    signingWorker: workers.signingWorker,
    ...(demo && {
      seed: (_store: MailStore, backend: BackendCore) => seedPhoneDemo(backend, () => readCorpus(DEMO_CORPUS_GZ), Date.now()),
      // a first seed the app ended part way: the folder holds only that mailbox and its caches, never anything of the person's
      stale: demoSeedStopped,
      discard() {
        new Directory(fileUrl(dir)).delete();
        expoFileSystem().makeDirectory(dir);
      },
    }),
    screen: {
      active: () => AppState.currentState === "active",
      behind: () => AppState.currentState === "background",
      listen(changed) {
        let was = AppState.currentState === "active";
        const sub = AppState.addEventListener("change", (state) => {
          const now = state === "active";
          if (now !== was) changed((was = now));
        });
        return () => sub.remove();
      },
    },
    network: phoneNetwork(),
    // plan 381 §4: yours notifies and badges; the sample mail does neither
    ...(!demo && phoneAttentionHost && { attention: phoneAttentionHost }),
    log: (level, message, extra) => {
      if (__DEV__) console[level === "info" ? "log" : level](`[engine] ${message}`, extra ?? "");
    },
  };
}

/**
 * Plan 381 §7: the device's network from expo-network (NWPathMonitor; ConnectivityManager on Android). Online unless it
 * says otherwise: a reachability it doesn't know yet isn't offline.
 */
const onlineOf = (s: Network.NetworkState) => s.isConnected !== false && s.isInternetReachable !== false;
function phoneNetwork(): NonNullable<EngineOptions["network"]> {
  let current: Network.NetworkState | undefined;
  return {
    async online() {
      const initial = await Network.getNetworkStateAsync();
      // An event during the initial read already gave us the newer route.
      current ??= initial;
      return onlineOf(current);
    },
    listen(changed) {
      const sub = Network.addNetworkStateListener((s) => {
        const previous = current?.type;
        current = s;
        changed(onlineOf(s), previous !== undefined && s.type !== undefined && previous !== s.type);
      });
      return () => sub.remove();
    },
  };
}

/** Opens `which`'s engine on the screens' transport; options that can't be built fail the open, never throw */
export async function phoneStart(which: Which, transport: Transport): Promise<Engine> {
  return startEngine(phoneOptions(which), transport);
}

const OPEN_FILE = () => `${documents()}/mailbox.json`;

/** Which mailbox was open last (`mailbox.json`), and the folder builds before plan 379 wrote */
export const phoneMailboxFiles = {
  readOpen(): Which {
    try {
      const f = new File(fileUrl(OPEN_FILE()));
      return whichOf(f.exists ? f.textSync() : null);
    } catch {
      return "mail";
    }
  },
  /**
   * Remembered once it's open. Yours is the file's absence, so the sample mail is the only thing ever written; one that
   * can't be written takes the file away, and yours opens next time, the safe way round (Astra's plan 379 review).
   */
  async writeOpen(which: Which): Promise<void> {
    const f = new File(fileUrl(OPEN_FILE()));
    if (which === "demo") {
      try {
        return await f.write(JSON.stringify({ open: which }));
      } catch (error) {
        if (f.exists) f.delete();
        throw error;
      }
    }
    if (f.exists) f.delete();
  },
  /** `terno/` only ever held the demo (plan 376's builds): it goes, quietly if it can't (Neon 7) */
  removeLegacy(): void {
    try {
      const old = new Directory(fileUrl(`${documents()}/terno`));
      if (old.exists) old.delete();
    } catch {
      // a folder left behind costs space, never the launch
    }
  },
};

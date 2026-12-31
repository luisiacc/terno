/**
 * Plan 587: the desktop's side of speech, over IPC: the models on disk, the microphone's permission and Apple's
 * recognizer. The page captures and shows; nothing here sees the words except to pass them on, and nothing is logged.
 */
import { join } from "node:path";
import { spawn } from "node:child_process";
import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent, Session, Shell, SystemPreferences, WebContents } from "electron";
import { speechPack, type RecognizerEvent } from "@terno/core/speech";
import { AppleSpeech } from "./apple";
import { mediaAllowed, microphoneSettingsUrl } from "./fence";
import { SpeechPacks, type SpeechPacksDeps } from "./packs";

export interface SpeechHostDeps {
  ipc: IpcMain;
  session: Session;
  shell: Shell;
  systemPreferences: SystemPreferences;
  userData: string;
  helper: string | null;
  /** a session of its own, which reaches the models' server and nothing else (downloader.ts) */
  fetch: SpeechPacksDeps["fetch"];
  appOrigins: readonly string[];
  trusted(event: IpcMainEvent | IpcMainInvokeEvent): boolean;
  pages(): Iterable<WebContents>;
}

/** a page's names for the recognizer, as `dictationNames` bounds them */
const MAX_NAMES = 12;
const MAX_NAME = 48;
/** one message of samples: a second's worth is 32 KB, and the ones said while it started come together */
const MAX_SAMPLES = 1024 * 1024;

export class SpeechHost {
  private readonly packs: SpeechPacks;
  private readonly apple: AppleSpeech<WebContents>;
  private readonly watched = new WeakSet<WebContents>();

  constructor(private readonly deps: SpeechHostDeps) {
    this.packs = new SpeechPacks({
      dir: join(deps.userData, "speech"),
      fetch: deps.fetch,
      onProgress: (id, received) => {
        for (const page of deps.pages()) if (!page.isDestroyed()) page.send("terno:speech-progress", id, received);
      },
    });
    this.apple = new AppleSpeech({ path: deps.helper, spawn: (command, args, options) => spawn(command, args, options) });
    this.fence();
    this.listen();
  }

  stop(): void {
    this.packs.stop();
    this.apple.leave();
  }

  private fence(): void {
    const { session, appOrigins } = this.deps;
    session.setPermissionRequestHandler((_contents, permission, callback, details) => {
      const media = "mediaTypes" in details ? (details.mediaTypes ?? []) : [];
      callback(mediaAllowed({ permission, media, mainFrame: details.isMainFrame, url: details.requestingUrl }, appOrigins) ?? true);
    });
    session.setPermissionCheckHandler((_contents, permission, origin, details) => {
      // a check for devices in general names no type: only the names of microphones depend on it
      const media = [details.mediaType === "unknown" ? "audio" : details.mediaType];
      return mediaAllowed({ permission, media, mainFrame: details.isMainFrame, url: details.requestingUrl ?? origin }, appOrigins) ?? true;
    });
  }

  private listen(): void {
    const { ipc, trusted, shell, systemPreferences } = this.deps;
    const known = (id: unknown): id is string => typeof id === "string" && speechPack(id) !== undefined;
    const run = (id: unknown): id is number => Number.isSafeInteger(id) && (id as number) > 0;

    ipc.handle("terno:speech-packs", (e) => (trusted(e) ? this.packs.list() : []));
    ipc.handle("terno:speech-get", (e, id: unknown) => (trusted(e) && known(id) ? this.packs.get(id) : "failed"));
    ipc.handle("terno:speech-remove", (e, id: unknown) => trusted(e) && known(id) && this.packs.remove(id));
    ipc.handle("terno:speech-read", (e, id: unknown) => (trusted(e) && known(id) ? this.packs.read(id) : null));
    ipc.on("terno:speech-cancel", (e, id: unknown) => void (trusted(e) && known(id) && this.packs.cancel(id)));

    ipc.handle("terno:speech-microphone", async (e) => {
      if (!trusted(e)) return "denied";
      // elsewhere the system says so when it's opened
      if (process.platform !== "darwin") return "granted";
      return (await systemPreferences.askForMediaAccess("microphone").catch(() => false)) ? "granted" : "denied";
    });
    ipc.handle("terno:speech-microphone-settings", (e) => {
      const url = trusted(e) ? microphoneSettingsUrl(process.platform) : null;
      if (url) void shell.openExternal(url);
      return url !== null;
    });

    ipc.handle("terno:speech-apple-languages", (e) => (trusted(e) ? this.apple.languages() : []));
    ipc.handle("terno:speech-apple-start", (e, id: unknown, tag: unknown, names: unknown) => {
      if (!trusted(e) || !run(id) || typeof tag !== "string") return false;
      const page = e.sender;
      this.follow(page);
      const spelled = Array.isArray(names) ? names.filter((n): n is string => typeof n === "string" && n.length <= MAX_NAME).slice(0, MAX_NAMES) : [];
      return this.apple.start(page, id, tag, spelled, (event: RecognizerEvent) => {
        if (!page.isDestroyed()) page.send("terno:speech-apple-event", id, event);
      });
    });
    ipc.on("terno:speech-apple-audio", (e, id: unknown, samples: unknown) => {
      if (trusted(e) && run(id) && samples instanceof ArrayBuffer && samples.byteLength <= MAX_SAMPLES) this.apple.audio(e.sender, id, new Uint8Array(samples));
    });
    ipc.on("terno:speech-apple-finish", (e, id: unknown) => void (trusted(e) && run(id) && this.apple.finish(e.sender, id)));
    ipc.on("terno:speech-apple-cancel", (e, id: unknown) => void (trusted(e) && run(id) && this.apple.cancel(e.sender, id)));
  }

  /** a reload, a crash or a closed window ends its recognizer */
  private follow(page: WebContents): void {
    if (this.watched.has(page)) return;
    this.watched.add(page);
    const leave = () => this.apple.leave(page);
    page.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) leave();
    });
    page.on("render-process-gone", leave);
    page.once("destroyed", leave);
  }
}

import { contextBridge, ipcRenderer } from "electron";
import { MENU_COMMANDS, type MenuCommand } from "./print-commands";
import { clockShiftOf, shiftClock } from "./window-clock";
import type { DesktopSpeech, RecognizerEvent } from "@terno/core/speech";
import { isMailLinkId, isMailtoDraft, noticeThreadId, type OpenTarget } from "@terno/core/mail-link";

// plan 167: the demo's fixed clock, before any of the page's scripts run (main passes it only then)
const clockShift = clockShiftOf(process.argv);
if (clockShift !== null) contextBridge.executeInMainWorld({ func: shiftClock, args: [clockShift] });

/**
 * Sandboxed preload. Only two things cross into the page: a MessagePort to the
 * backend (handshake: the page asks, we hand over the latest port once) and a
 * few vetted desktop helpers (printing and diagnostics among them).
 */
let port: MessagePort | null = null;
let wanted = false;
const documentToken = crypto.randomUUID();

function deliver() {
  if (port && wanted) {
    window.postMessage("terno:backend-port", "*", [port]);
    port = null;
    wanted = false;
  }
}

ipcRenderer.on("terno:backend-port", (event) => {
  port = event.ports[0] ?? null;
  deliver();
});

window.addEventListener("message", (e) => {
  if (e.source === window && e.data === "terno:request-port") {
    wanted = true;
    deliver();
  }
});

contextBridge.exposeInMainWorld("ternoDesktop", {
  platform: process.platform,
  version: ipcRenderer.sendSync("terno:version") as string,
  openExternal: (url: string) => ipcRenderer.send("terno:open-external", String(url)),
  agentInfo: () => ipcRenderer.invoke("terno:agent-info"),
  // plan 328: System Settings at Privacy & Security → Contacts (main opens that one page and nothing else)
  openContactsSettings: () => ipcRenderer.invoke("terno:open-contacts-settings"),
  // plan 313: whether Terno is the default email app, and making it so (main reads and asks LaunchServices)
  defaultMail: {
    state: () => ipcRenderer.invoke("terno:default-mail", "state"),
    make: () => ipcRenderer.invoke("terno:default-mail", "make"),
  },
  // plan 366: opening at sign-in (Windows only: elsewhere the page never sees it)
  ...(process.platform === "win32" && {
    loginItem: {
      state: () => ipcRenderer.invoke("terno:login-item", "state"),
      set: (on: boolean) => ipcRenderer.invoke("terno:login-item", on === true ? "on" : "off"),
    },
  }),
  // plan 330: Terno in an agent app's settings; main checks the action, the app and the status the row showed
  agentApps: {
    read: (id: string) => ipcRenderer.invoke("terno:agent-apps", "read", String(id)),
    add: (id: string, seen: string) => ipcRenderer.invoke("terno:agent-apps", "add", String(id), String(seen)),
    remove: (id: string, seen: string) => ipcRenderer.invoke("terno:agent-apps", "remove", String(id), String(seen)),
    addSkill: () => ipcRenderer.invoke("terno:agent-apps", "add-skill", "claude-code"),
    onChanged: (listener: () => void) => {
      const handler = () => listener();
      ipcRenderer.on("terno:agent-apps-changed", handler);
      return () => void ipcRenderer.removeListener("terno:agent-apps-changed", handler);
    },
  },
  // validated in main; main also remembers it for the next window's first frame
  setAppearance: (a: { themeSource: string; background: string; vibrancy: boolean; foreground?: string }) =>
    ipcRenderer.send("terno:appearance", {
      themeSource: String(a?.themeSource),
      background: String(a?.background),
      vibrancy: a?.vibrancy === true,
      // plan 366: Windows only (its window buttons' glyphs); absent, the message is as before
      ...(typeof a?.foreground === "string" && { foreground: a.foreground }),
    }),
  // the print document and its options; main validates every field and owns the CSP, title and footer
  print: (job: unknown) => ipcRenderer.invoke("terno:print", job),
  showSaved: (exportId: string) => ipcRenderer.invoke("terno:show-saved", String(exportId)),
  // plan 212: an attachment opened by the OS from a private copy; main checks the name, size and type again
  openAttachment: (name: string, bytes: ArrayBuffer) => ipcRenderer.invoke("terno:open-attachment", String(name), bytes),
  // plan 468: the files of a Finder copy the user pasted (names and types under a snapshot; main keeps the paths)
  clipboardFiles: {
    list: () => ipcRenderer.sendSync("terno:clipboard-files") as unknown,
    read: (snapshot: number, index: number) => ipcRenderer.invoke("terno:clipboard-file-read", Number(snapshot), Number(index)),
  },
  // plan 587: dictation's models on this computer, the microphone's permission and Apple's recognizer (main checks every argument)
  speech: {
    packs: () => ipcRenderer.invoke("terno:speech-packs"),
    get: (id) => ipcRenderer.invoke("terno:speech-get", String(id)),
    cancel: (id) => ipcRenderer.send("terno:speech-cancel", String(id)),
    remove: (id) => ipcRenderer.invoke("terno:speech-remove", String(id)),
    read: (id) => ipcRenderer.invoke("terno:speech-read", String(id)),
    onProgress: (listener) => {
      const relay = (_e: unknown, id: string, received: number) => listener(id, received);
      ipcRenderer.on("terno:speech-progress", relay);
      return () => void ipcRenderer.removeListener("terno:speech-progress", relay);
    },
    microphone: () => ipcRenderer.invoke("terno:speech-microphone"),
    openMicrophoneSettings: () => ipcRenderer.invoke("terno:speech-microphone-settings"),
    appleLanguages: () => ipcRenderer.invoke("terno:speech-apple-languages"),
    appleStart: (run, tag, names) => ipcRenderer.invoke("terno:speech-apple-start", Number(run), String(tag), Array.isArray(names) ? names.map(String) : []),
    appleAudio: (run, samples) => ipcRenderer.send("terno:speech-apple-audio", Number(run), samples),
    appleFinish: (run) => ipcRenderer.send("terno:speech-apple-finish", Number(run)),
    appleCancel: (run) => ipcRenderer.send("terno:speech-apple-cancel", Number(run)),
    onApple: (listener) => {
      const relay = (_e: unknown, run: number, event: RecognizerEvent) => listener(run, event);
      ipcRenderer.on("terno:speech-apple-event", relay);
      return () => void ipcRenderer.removeListener("terno:speech-apple-event", relay);
    },
  } satisfies DesktopSpeech,
  // plan 107: a folder's .mbox: main shows the save panel, appends each piece to a temp file, renames it into place
  mboxExport: {
    begin: (name: string) => ipcRenderer.invoke("terno:export-begin", String(name)),
    write: (id: string, chunk: string) => ipcRenderer.invoke("terno:export-write", String(id), String(chunk)),
    end: (id: string) => ipcRenderer.invoke("terno:export-end", String(id)),
    abort: (id: string) => ipcRenderer.invoke("terno:export-abort", String(id)),
  },
  // diagnostics: main validates every batch (schema, size, rate) and owns files, reports and the export dialog
  diag: {
    info: () => ipcRenderer.sendSync("terno:diag-info") as unknown,
    push: (batch: unknown) => ipcRenderer.send("terno:diag", batch),
    state: () => ipcRenderer.invoke("terno:diag-state"),
    decide: (ids: string[], decision: "send" | "dismiss") => ipcRenderer.invoke("terno:diag-decide", Array.isArray(ids) ? ids.map(String) : [], String(decision)),
    preview: (target: string) => ipcRenderer.invoke("terno:diag-preview", String(target)),
    // plan 332: the user's feedback, as plain strings (main validates it again)
    feedback: (input: { kind: string; message: string; email?: string }) => ipcRenderer.invoke("terno:diag-feedback", { kind: String(input?.kind), message: String(input?.message), email: typeof input?.email === "string" ? input.email : undefined }),
    export: () => ipcRenderer.invoke("terno:diag-export"),
    showLogs: () => ipcRenderer.invoke("terno:diag-show-logs"),
    resetInstall: () => ipcRenderer.invoke("terno:diag-reset-install"),
    restartEngine: () => ipcRenderer.invoke("terno:engine-restart"),
    onChange: (listener: () => void) => {
      const relay = () => listener();
      ipcRenderer.on("terno:diag-event", relay);
      return () => ipcRenderer.removeListener("terno:diag-event", relay);
    },
  },
  // in-app updates: main owns the state, the policy and the install; the page draws and asks
  updates: {
    state: () => ipcRenderer.invoke("terno:updates-state"),
    check: () => ipcRenderer.invoke("terno:updates-check"),
    download: () => ipcRenderer.invoke("terno:updates-download"),
    install: () => ipcRenderer.invoke("terno:updates-install"),
    setPrefs: (p: { mode: string; channel: string }) => ipcRenderer.invoke("terno:updates-prefs", { mode: String(p?.mode), channel: String(p?.channel) }),
    seen: () => ipcRenderer.send("terno:updates-seen"),
    // plan 95: "Update Terno" (check if needed, download, restart once Squirrel has it)
    updateNow: () => ipcRenderer.invoke("terno:updates-now"),
    onState: (listener: (state: unknown) => void) => {
      const relay = (_e: unknown, state: unknown) => listener(state);
      ipcRenderer.on("terno:updates-event", relay);
      return () => ipcRenderer.removeListener("terno:updates-event", relay);
    },
  },
  // plan 95: the mailbox gate (being upgraded, or why it can't open); main decides, the page asks
  mailbox: {
    state: () => ipcRenderer.invoke("terno:mailbox-state"),
    retry: () => ipcRenderer.invoke("terno:mailbox-retry"),
    onState: (listener: (gate: unknown) => void) => {
      const relay = (_e: unknown, gate: unknown) => listener(gate);
      ipcRenderer.on("terno:mailbox-event", relay);
      return () => ipcRenderer.removeListener("terno:mailbox-event", relay);
    },
  },
  // before any quit or update: main asks, the page saves every draft and answers (main waits 5 s at most)
  onFlushDrafts: (flush: () => Promise<boolean>, acquire?: () => (() => void) | null) => {
    const leases = new Map<unknown, () => void>();
    const release = (_e: unknown, id: unknown, document: unknown) => { if (document === documentToken) { leases.get(id)?.(); leases.delete(id); } };
    const relay = (_e: unknown, id: unknown, hold: unknown, document: unknown) => {
      if (document !== documentToken) return;
      try {
        if (hold === true) {
          const lease = acquire?.();
          if (!lease) { ipcRenderer.send("terno:flush-done", id, false, documentToken); return; }
          leases.set(id, lease);
        }
        void flush().catch(() => false).then((saved) => ipcRenderer.send("terno:flush-done", id, saved === true, documentToken));
      } catch { ipcRenderer.send("terno:flush-done", id, false, documentToken); }
    };
    ipcRenderer.on("terno:flush-drafts", relay);
    ipcRenderer.on("terno:flush-release", release);
    ipcRenderer.send("terno:flush-ready", documentToken);
    return () => {
      ipcRenderer.removeListener("terno:flush-drafts", relay);
      ipcRenderer.removeListener("terno:flush-release", release);
      for (const lease of leases.values()) lease();
      leases.clear();
    };
  },
  onReloadRefused: (listener: (anyway: () => void) => void) => {
    const relay = (_event: unknown, id: unknown) => { if (Number.isSafeInteger(id)) listener(() => ipcRenderer.send("terno:reload-anyway", id)); };
    ipcRenderer.on("terno:reload-refused", relay);
    return () => ipcRenderer.removeListener("terno:reload-refused", relay);
  },
  // plan 41: a notification's click (a conversation id, or null for the Inbox); plan 201: a link's message (its
  // canonical Message-ID); plan 313: a mailto. Main holds it until the page listens.
  onOpen: (listener: (target: OpenTarget) => void) => {
    const relay = (_e: unknown, target: unknown) => {
      const t = target as { kind?: unknown; threadId?: unknown; id?: unknown; accountId?: unknown } | null;
      if (t?.kind === "link") return isMailLinkId(t.id) ? listener({ kind: "link", id: t.id }) : undefined;
      // plan 332: Help → Send Feedback…
      if (t?.kind === "feedback") return listener({ kind: "feedback" });
      // plan 343: the page after paying for Pro
      if (t?.kind === "pro") return listener({ kind: "pro" });
      // plan 313: a new message from a mailto main read (null: one it couldn't), its shape checked again
      if (t?.kind === "mailto") {
        const draft = (t as { draft?: unknown }).draft;
        return draft === null || isMailtoDraft(draft) ? listener({ kind: "mailto", draft }) : undefined;
      }
      // anything that isn't a notification's click opens nothing (never the Inbox)
      if (t?.kind !== "thread") return;
      const threadId = t?.kind === "thread" ? t.threadId : null;
      // plan 238: the one account the notice's mail is in
      const accountId = t?.kind === "thread" && Number.isSafeInteger(t.accountId) && (t.accountId as number) > 0 ? (t.accountId as number) : undefined;
      listener({ kind: "thread", threadId: noticeThreadId(threadId), ...(accountId !== undefined && { accountId }) });
    };
    ipcRenderer.on("terno:open", relay);
    ipcRenderer.send("terno:open-ready");
    return () => ipcRenderer.removeListener("terno:open", relay);
  },
  // plan 317: Edit → Find's accelerators are the menu's: the renderer's own key handler leaves ⌘F and ⌘G to it
  menuOwnsFind: true,
  // the Archivo and Ver menus' commands, whitelisted
  onCommand: (listener: (command: MenuCommand) => void) => {
    const relay = (_e: unknown, command: unknown) => {
      if (MENU_COMMANDS.includes(command as MenuCommand)) listener(command as MenuCommand);
    };
    ipcRenderer.on("terno:command", relay);
    return () => ipcRenderer.removeListener("terno:command", relay);
  },
});

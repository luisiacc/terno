import type { MailboxGate } from "@terno/core/mailbox";
import type { OpenTarget } from "@terno/core/mail-link";
import type { Channel, DiagView, FeedbackInput, FeedbackResult, ReportEvent } from "@terno/core/diag";
import type { UpdateChannel, UpdateMode, UpdateState } from "@terno/core/updates";

/** Diagnostics through main (apps/desktop/src/diag/main.ts validates and owns everything). */
export interface DesktopDiag {
  info(): { version: string; sha: string; build: string; channel: Channel; session: string; dsn: boolean } | null;
  /** log entries, the breadcrumb mirror and records, batched */
  push(batch: { entries?: unknown[]; crumbs?: unknown[]; records?: unknown[]; dropped?: number }): void;
  state(): Promise<DiagView | null>;
  decide(ids: string[], decision: "send" | "dismiss"): Promise<{ sent: number }>;
  /** a record's exact report, or "sample" */
  preview(target: string): Promise<{ event: ReportEvent; host: string | null } | null>;
  /** plan 332: the user's feedback from About; older shells don't have it */
  feedback?(input: FeedbackInput): Promise<FeedbackResult>;
  export(): Promise<{ status: "saved" | "cancelled" | "failed"; name?: string }>;
  showLogs(): Promise<boolean>;
  resetInstall(): Promise<string | null>;
  restartEngine(): Promise<boolean>;
  onChange(listener: () => void): () => void;
}

/** Plan 468: the files of a Finder copy the user pasted, as main lists them (apps/desktop/src/clipboard-files.ts): never paths. */
export interface DesktopClipboardFiles {
  /** within the paste event: its files (none: `files: []`, the page's own paste), under a snapshot that `read` names */
  list(): unknown;
  read(snapshot: number, index: number): Promise<
    | { status: "ok"; name: string; type: string; bytes: ArrayBuffer }
    | { status: "folder" | "gone" | "denied" | "failed"; name: string }
    | { status: "too-large"; name: string; size: number }
    | null
  >;
}

/** A print job for main (apps/desktop/src/print-policy.ts validates it). */
export interface DesktopPrintJob {
  html: string;
  action: "print" | "pdf";
  paper: "letter" | "a4";
  subject: string;
  headers: boolean;
  remote: string[];
}

export type DesktopPrintResult =
  | { status: "submitted" | "cancelled" }
  | { status: "saved"; exportId: string; name: string }
  | { status: "failed"; reason: "no-printers" | "error" };

/** Plan 313: Terno as the default email app, as main reads it (apps/desktop/src/default-mail.ts). */
/** plan 366: whether Terno opens when the user signs in to Windows */
export interface LoginItemState {
  can: boolean;
  /** Terno's entry is there */
  on: boolean;
  /** …but Windows' Startup apps setting turned it off */
  blocked: boolean;
  /** plan 368 (the Store's copy): Terno can't change it; the user can in Windows' Startup apps, or only their organization */
  managed?: "windows" | "policy";
}

export interface DefaultMailState {
  /** it can be made the default here (a packaged Mac app on the user's own profile) */
  can: boolean;
  isDefault: boolean;
  /** the app that opens email links now ("Mail"), when the system says */
  current: string | null;
  /** plan 368 (Windows): that app is another copy of Terno, not this one */
  otherCopy?: boolean;
}

/** Plan 330: an agent app's standing, as main reads it (apps/desktop/src/agent-apps.ts). */
export type AgentAppId = "claude-code" | "codex" | "claude-desktop";
export type AgentAppStatus = "set-up" | "absent" | "other" | "conflict" | "elsewhere" | "unknown" | "missing";
export type AgentSkillStatus = "current" | "missing" | "old" | "user";
export type AgentAppError = "not-found" | "timed-out" | "failed" | "unreadable" | "changed" | "bridge-missing" | "elsewhere" | "conflict" | "unavailable";
export interface AgentAppState {
  id: AgentAppId;
  status: AgentAppStatus;
  skill?: AgentSkillStatus;
}
export interface AgentAppsRead {
  can: boolean;
  seq: number;
  app: AgentAppState | null;
}
export interface AgentAppsResult {
  ok: boolean;
  error?: AgentAppError;
  skillError?: AgentAppError;
  seq: number;
  app: AgentAppState | null;
}

export interface DesktopBridge {
  platform: string;
  version: string;
  openExternal(url: string): void;
  /** `profile`: the folder every agent entry is bound to (older shells don't say) */
  agentInfo(): Promise<{ mcpCommand: string | null; socketPath: string; skillPath: string; profile?: string }>;
  /** plan 330: Terno in Claude Code's, Codex's and Claude Desktop's settings (null: an untrusted caller); older shells don't have it */
  agentApps?: {
    read(id: AgentAppId): Promise<AgentAppsRead | null>;
    add(id: AgentAppId, seen: AgentAppStatus): Promise<AgentAppsResult | null>;
    remove(id: AgentAppId, seen: AgentAppStatus): Promise<AgentAppsResult | null>;
    addSkill(): Promise<AgentAppsResult | null>;
    onChanged(listener: () => void): () => void;
  };
  /** native theme source, window background (#rrggbb) and sidebar vibrancy; older shells don't have it */
  setAppearance?(appearance: { themeSource: "system" | "light" | "dark"; background: string; vibrancy: boolean; foreground?: string }): void;
  /** prints in a hidden window (the system dialog) or exports a PDF after a save panel */
  print?(job: DesktopPrintJob): Promise<DesktopPrintResult>;
  /** reveals a PDF this session exported, by the id its export returned */
  showSaved?(exportId: string): Promise<boolean>;
  /** plan 212: opens an attachment in the app the OS picks, from a private copy; older shells don't have it */
  openAttachment?(name: string, bytes: ArrayBuffer): Promise<{ status: "opened" | "busy" | "failed" }>;
  /** plan 468: the files on the system clipboard (a Finder copy), read by main; older shells don't have it */
  clipboardFiles?: DesktopClipboardFiles;
  /** plan 587: dictation (older shells don't have it) */
  speech?: import("@terno/core/speech").DesktopSpeech;
  /** plan 107: a folder's .mbox, written by main (older shells don't have it) */
  mboxExport?: DesktopMboxExport;
  /** the menu's commands (Archivo, Ver) */
  onCommand?(listener: (command: "thread.print" | "thread.exportPdf" | "list.toggleUnread" | "updates.check" | "nav.back" | "nav.forward" | "reader.find" | "reader.findNext" | "reader.findPrevious" | "palette.open" | "help.shortcuts" | "tips.reset" | "setup.show" | "dev.simulatePurchase" | "dev.showProOffer" | "dev.showChristmasOffer") => void): () => void;
  /** plan 317: Edit → Find holds ⌘F, ⌘G and ⇧⌘G (older shells don't: the renderer takes the keys itself) */
  menuOwnsFind?: boolean;
  /** plan 41: a notification's click opens its conversation (null: the Inbox); plan 201: a link opens its message */
  onOpen?(listener: (target: OpenTarget) => void): () => void;
  /** plan 328: System Settings at Privacy & Security → Contacts (false: an untrusted caller or not a Mac); older shells don't have it */
  openContactsSettings?(): Promise<boolean>;
  /** plan 313: whether Terno opens email links, and making it so (null: an untrusted caller); older shells don't have it */
  defaultMail?: {
    state(): Promise<DefaultMailState | null>;
    make(): Promise<{ ok: boolean; state: DefaultMailState } | null>;
  };
  /** plan 366: opening at sign-in, in the tray (Windows only) */
  loginItem?: {
    state(): Promise<LoginItemState | null>;
    set(on: boolean): Promise<LoginItemState | null>;
  };
  /** older shells don't have it */
  diag?: DesktopDiag;
  /** in-app updates (main owns the state and the install); older shells don't have it */
  updates?: DesktopUpdates;
  /** plan 95: the mailbox gate; older shells don't have it */
  mailbox?: DesktopMailbox;
  /** before a quit or an update main asks the page to save its drafts, and waits for the promise (5 s at most) */
  onFlushDrafts?(flush: () => Promise<boolean>, acquire?: () => (() => void) | null): () => void;
  /** A refused native reload; the action is bound to that exact disclosed window/document request. */
  onReloadRefused?(listener: (anyway: () => void) => void): () => void;
}

/** Plan 107: an .mbox export's file through main (apps/desktop/src/mbox-export.ts): the save panel, then appends, then the rename. */
export interface DesktopMboxExport {
  /** the save panel for `<name>.mbox`, then a temp file beside the target */
  begin(name: string): Promise<{ status: "ready"; id: string } | { status: "cancelled" | "failed" }>;
  /** false: the file can't be written (it's gone) */
  write(id: string, chunk: string): Promise<boolean>;
  /** renamed into place */
  end(id: string): Promise<{ status: "saved"; name: string } | { status: "cancelled" } | { status: "failed" }>;
  /** the temp file is deleted */
  abort(id: string): Promise<boolean>;
}

/** In-app updates through main (apps/desktop/src/updates/main.ts validates every call). */
export interface DesktopUpdates {
  state(): Promise<UpdateState | null>;
  /** a manual check (one grant, local mode included) */
  check(): Promise<UpdateState | null>;
  /** a manual download (the second grant) */
  download(): Promise<UpdateState | null>;
  /** drafts flushed, the backend closed, then Squirrel swaps and relaunches (a send in flight defers it) */
  install(): Promise<UpdateState | null>;
  setPrefs(prefs: { mode: UpdateMode; channel: UpdateChannel }): Promise<UpdateState | null>;
  /** "Terno updated to …" was shown */
  seen(): void;
  /** plan 95: "Update Terno": a check if needed, the download, then the restart once Squirrel has it (older shells don't have it) */
  updateNow?(): Promise<UpdateState | null>;
  onState(listener: (state: UpdateState) => void): () => void;
}

/** Plan 95: the mailbox gate through main (apps/desktop/src/mailbox/host.ts refuses what doesn't apply). */
export interface DesktopMailbox {
  state(): Promise<MailboxGate | null>;
  /** Try Again: a fresh start of the mail engine */
  retry(): Promise<boolean>;
  onState(listener: (gate: MailboxGate) => void): () => void;
}

declare global {
  interface Window {
    ternoDesktop?: DesktopBridge;
  }
}

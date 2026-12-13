import type { MailboxGate } from "@terno/core/mailbox";
import type { ContactsAccess } from "@terno/core/rpc";

/** Messages between main and the backend utility process (parent port). */
export type MainToBackend =
  | { type: "init"; dbPath: string; demo: boolean; dev: boolean; /** plan 146: a local build, whose environment Dev mode may read */ devMode: boolean; /** plan 345: an unpackaged dev run, not a test build: with no Pro server set, a local stand-in is its Pro server */ proStandIn: boolean; socketPath: string; tokenPath: string; version: string; diag: { session: string; build: string; channel: "production" | "dev" | "test" | "demo" }; testSmtpPort?: number; testImapInsecure?: boolean; /** plan 161, the demo mailbox only (test-hooks.ts) */ testNow?: number; testNetLog?: string; /** plan 292: the written demo mailbox's folder (a dev build's demo only, demo-corpus.ts) */ demoCorpus?: string; /** plan 328: main can run the Mac's Contacts reader (never for the demo mailbox) */ contacts: boolean; /** plan 328: the written demo's faces' folder (a dev build's demo only; used when the profile's edition is the written one) */ demoFaces?: string; /** plan 366: the demo's conversation of real files (test-hooks.ts `demoFilesWanted`) */ demoFiles?: boolean; online: boolean; /** plan 176: a Terno window has focus now */ focused: boolean }
  | { type: "port"; clientId: string }
  /** plan 426: the code cache's key, first, to an engine forked with a cache (backend-boot.ts reads it) */
  | { type: "code-cache-key"; key: string }
  /** plan 20: the network changed (network-watch.ts), or the Mac woke up */
  | { type: "network"; online: boolean; reason: "network" | "wake" | "online" | "offline" }
  /** plan 176: a Terno window has focus, or none has any more (the OS's word: a mail frame's focus is still the window's) */
  | { type: "focus"; focused: boolean }
  /**
   * Quitting or updating: stop starting ops, give a send in flight until the
   * deadline, close the database (its WAL checkpointed) and answer. `force`
   * (a plain quit) closes even if a send is still going; otherwise the
   * backend keeps running and says "sending", then "sends-idle" once it isn't.
   */
  | { type: "shutdown"; id: number; deadlineMs: number; force: boolean }
  /** plan 293 (CASA 4.1.4): a failure carries no text, only ok: false */
  | { type: "secret-result"; id: number; ok: boolean; value?: string | number[] | (string | null)[] }
  /** plan 328: a batch of a listing's lines, in order, before its result */
  | { type: "contacts-lines"; id: number; lines: string[] }
  /** plan 328: a reader's run ended: the access it printed (status, request), or only whether a listing finished */
  | { type: "contacts-result"; id: number; ok: boolean; access?: ContactsAccess }
  /** plan 328: something changed in Contacts while the backend watches */
  | { type: "contacts-changed" }
  /** plan 335: a code was copied from its notification (the message it came in) */
  | { type: "code-copied"; messageId: number };

export type BackendToMain =
  | { type: "ready" }
  /** plan 156: how its bundle was compiled (logged: it's what a slow launch is asked first) */
  | { type: "code-cache"; outcome: "accepted" | "rejected" | "none" }
  /** plan 95: the mailbox is being migrated, or it opened */
  | { type: "gate"; gate: MailboxGate }
  /** plan 95: the mailbox can't open, for a reason the window explains (the process exits next; main doesn't restart it) */
  | { type: "open-failed"; gate: MailboxGate }
  | { type: "shutdown-result"; id: number; outcome: "closed" | "forced" | "sending" }
  | { type: "sends-idle" }
  | { type: "secret"; id: number; op: "encrypt"; plain: string }
  | { type: "secret"; id: number; op: "decrypt"; blob: number[] }
  /** blobs sealed under Única's keychain item: main opens them through the keychain helper */
  | { type: "legacy-secrets"; id: number; blobs: number[][] }
  | { type: "open-external"; url: string }
  | { type: "policy"; localMode: boolean; errorReports: "ask" | "always" | "never"; language: string }
  /** diagnostics: log entries (batched), the breadcrumb mirror, and records; main validates all of it again */
  | { type: "diag"; entries: unknown[] }
  | { type: "diag-ring"; crumbs: unknown[] }
  | { type: "diag-record"; record: unknown }
  /** plan 41: the Inbox's unread count for the Dock, and a notice for important new mail (main validates both) */
  | { type: "badge"; count: number }
  /** plan 335: a code's notice carries its digits beside it, for Copy (main checks them) */
  | { type: "notify"; notice: unknown; code?: unknown }
  /** plan 328: run the Contacts reader (status, request or list) and answer with `contacts-result` */
  | { type: "contacts"; id: number; op: "status" | "request" | "list" }
  /** plan 328: the listing `id` isn't wanted any more (turned off, a newer one) */
  | { type: "contacts-cancel"; id: number }
  /** plan 328: the backend took one batch of the listing `id` (main pauses the reader while two wait) */
  | { type: "contacts-ack"; id: number }
  /** plan 328: watch Contacts for changes while the switch is on */
  | { type: "contacts-watch"; on: boolean };

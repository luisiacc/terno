/**
 * Plan 328 revision 3: the backend's Contacts source on the desktop. The backend runs in a utility process; main runs
 * the reader (contacts.ts), so this asks main over the parent port and turns its answers back into the source the icon
 * service uses. A listing's batches are handed to the service one at a time, in order, each awaited.
 */
import type { ContactPhotoSource } from "@terno/backend";
import type { ContactsAccess } from "@terno/core/rpc";
import type { BackendToMain, MainToBackend } from "./ipc";

type Reply = Extract<MainToBackend, { type: "contacts-lines" | "contacts-result" | "contacts-changed" }>;

interface Pending {
  resolve(access: ContactsAccess | null): void;
  reject(error: Error): void;
  /** a listing's batches, handed over in order */
  lines?: (lines: string[]) => Promise<void>;
  chain: Promise<void>;
}

export class MainContactPhotos implements ContactPhotoSource {
  private next = 1;
  private readonly pending = new Map<number, Pending>();
  private onChange: (() => void) | null = null;

  constructor(private readonly send: (m: BackendToMain) => void) {}

  /** main's answers (backend-entry routes the `contacts-*` messages here) */
  receive(m: Reply): void {
    if (m.type === "contacts-changed") return void this.onChange?.();
    const p = this.pending.get(m.id);
    if (!p) return;
    if (m.type === "contacts-lines") {
      const handle = p.lines;
      // taken: main lets the reader go on (it pauses it while two batches wait)
      if (handle) p.chain = p.chain.then(() => handle(m.lines)).then(() => this.send({ type: "contacts-ack", id: m.id }));
      return;
    }
    this.pending.delete(m.id);
    // the result waits for the batches before it
    void p.chain.then(
      () => (m.ok ? p.resolve(m.access ?? null) : p.reject(new Error("the Contacts reader failed"))),
      (error: unknown) => p.reject(error instanceof Error ? error : new Error(String(error))),
    );
  }

  private ask(op: "status" | "request" | "list", lines?: (lines: string[]) => Promise<void>, signal?: AbortSignal): Promise<ContactsAccess | null> {
    signal?.throwIfAborted();
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(id);
        this.send({ type: "contacts-cancel", id });
        reject(signal!.reason);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      const done = <T,>(f: (v: T) => void) => (v: T) => {
        signal?.removeEventListener("abort", onAbort);
        f(v);
      };
      this.pending.set(id, { resolve: done(resolve), reject: done(reject), lines, chain: Promise.resolve() });
      this.send({ type: "contacts", id, op });
    });
  }

  private async access(op: "status" | "request"): Promise<ContactsAccess> {
    const access = await this.ask(op);
    if (!access) throw new Error("the Contacts reader printed no access");
    return access;
  }

  status(): Promise<ContactsAccess> {
    return this.access("status");
  }

  request(): Promise<ContactsAccess> {
    return this.access("request");
  }

  async list(each: (lines: string[]) => Promise<void>, signal: AbortSignal): Promise<void> {
    await this.ask("list", each, signal);
  }

  watch(onChange: () => void): () => void {
    this.onChange = onChange;
    this.send({ type: "contacts-watch", on: true });
    return () => {
      if (this.onChange !== onChange) return;
      this.onChange = null;
      this.send({ type: "contacts-watch", on: false });
    };
  }
}

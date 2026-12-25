import { fromBase64Url, toBase64Url } from "@terno/cloud-protocol";
import type { MailStore } from "@terno/store";
import { deriveShareKeys, MlDsaWorker, newRoot, ROOT_BYTES, type ShareKeys, type SignerPort } from "@terno/sync";
import type { SecretAccess } from "../secret-access";

/**
 * Plan 320 §3.5, §4.1: the account key `R`, one per Terno account and epoch, in the secret store as
 * `share:root:<accountId>:<epoch>`, and what's derived from it, kept in memory while it's used. A new `R` is stored
 * **before** any call that registers it (the bootstrap, Start over, a lost-or-stolen removal), so a lost response never
 * leaves the account set up with a key no device has.
 */

const PREFIX = "share:root:";
/** plan 540: this phone's own key for its mailboxes' handles while it stands alone (`SoloPush`) */
const soloName = (accountId: string) => `push:solo:${accountId}`;
export const rootName = (accountId: string, epoch: number) => `${PREFIX}${accountId}:${epoch}`;

export interface KeyringHost {
  /**
   * the host's dedicated signing worker (the web build), made the first time a key needs it: ML-DSA signs there where
   * WebCrypto has no ML-DSA, never on the backend's loop (the post-quantum review, A5)
   */
  signingWorker?(): SignerPort;
  log?(level: "info" | "warn", message: string, extra?: unknown): void;
  /**
   * plan 376 (Astra's review of step 5, 2): the signing worker stopped, and every key it held with it. What holds keys
   * from before (a running records engine) takes them again.
   */
  signerStopped?(): void;
}

/** said once a run: a key that signs ML-DSA on the backend's own loop (noble's ~10 ms, tail past 60 ms) */
let fellBack = false;

export class ShareKeyring {
  /** derived keys by secret name: HKDF, Ed25519 and ML-DSA-65 (its keygen ~2 ms) once per epoch, not per request */
  private readonly derived = new Map<string, Promise<ShareKeys>>();
  private worker: MlDsaWorker | null = null;

  constructor(
    private readonly secrets: SecretAccess,
    private readonly store: Pick<MailStore, "secrets">,
    private readonly host: KeyringHost = {},
  ) {}

  /** derives an epoch's keys; on the desktop WebCrypto signs ML-DSA (Electron's Node 24), and a fall back to noble is said once (G7) */
  private derive(root: Uint8Array): Promise<ShareKeys> {
    const make = this.host.signingWorker;
    // a worker that stopped took its keys: every epoch derives again, on a new one (plan 376)
    const worker = make ? () => (this.worker ??= this.started(make)) : null;
    return deriveShareKeys(root, { worker }).then((keys) => {
      if ("noble" in keys.signingKey.mlDsa && !fellBack) {
        fellBack = true;
        this.host.log?.("warn", "sync.keys: ML-DSA signs on the backend's loop (no WebCrypto ML-DSA, no signing worker)", { node: typeof process === "undefined" ? null : (process.versions?.node ?? null) });
      }
      return keys;
    });
  }

  private started(make: () => SignerPort): MlDsaWorker {
    const worker: MlDsaWorker = new MlDsaWorker(make(), () => {
      if (this.worker !== worker) return;
      this.worker = null;
      this.derived.clear();
      this.host.log?.("warn", "sync.keys: the signing worker stopped; keys derive again on a new one");
      this.host.signerStopped?.();
    });
    return worker;
  }

  /**
   * Keeps an epoch's derivation. One that fails is forgotten, so the next call derives again (a worker that couldn't
   * start), but never a newer one in its place (Astra's review of step 5, 4).
   */
  private remember(name: string, keys: Promise<ShareKeys>): void {
    this.derived.set(name, keys);
    keys.catch(() => {
      if (this.derived.get(name) === keys) this.derived.delete(name);
    });
  }

  /** an epoch let go: the signing worker wipes its key (Astra's review of step 5, 3) */
  private release(name: string): void {
    const keys = this.derived.get(name);
    this.derived.delete(name);
    void keys?.then((k) => ("worker" in k.signingKey.mlDsa ? k.signingKey.mlDsa.worker.release() : undefined)).catch(() => {});
  }

  /** The epoch's keys, or null when this Mac doesn't hold its `R` (never paired into it, or signed out). */
  async keys(accountId: string, epoch: number): Promise<ShareKeys | null> {
    const name = rootName(accountId, epoch);
    const cached = this.derived.get(name);
    if (cached) return cached;
    const blob = await this.store.secrets.get(name);
    if (!blob) return null;
    const root = fromBase64Url(await this.secrets.open(name, blob, "other"));
    if (!root || root.length !== ROOT_BYTES) return null;
    // deriveShareKeys reads `root` synchronously before its first await, so wiping immediately never retains `root` on worker failure
    const keys = this.derive(root);
    root.fill(0);
    this.remember(name, keys);
    return keys;
  }

  /** whether this Mac holds the epoch's `R` (no secret opened) */
  has(accountId: string, epoch: number): Promise<boolean> {
    return this.store.secrets.has(rootName(accountId, epoch));
  }

  /** Keeps `root` for the epoch (before any call names it) and returns its keys. */
  async keep(accountId: string, epoch: number, root: Uint8Array): Promise<ShareKeys> {
    const name = rootName(accountId, epoch);
    await this.secrets.put(name, toBase64Url(root), "other");
    const keys = this.derive(root);
    this.remember(name, keys);
    return keys;
  }

  /** A new `R` for an epoch this Mac starts (the bootstrap, Start over, lost or stolen), stored first. */
  async create(accountId: string, epoch: number): Promise<ShareKeys> {
    const root = newRoot();
    try {
      return await this.keep(accountId, epoch, root);
    } finally {
      root.fill(0);
    }
  }

  /** Forgets one epoch's `R` (an older one once a newer is kept, or one the server refused to register). */
  async drop(accountId: string, epoch: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return;
    const name = rootName(accountId, epoch);
    if (await this.store.secrets.has(name)) {
      if (signal?.aborted) return;
      this.release(name);
      await this.secrets.delete(name, "other");
    } else {
      this.release(name);
    }
  }

  /** Plan 540: the key of a phone alone, made the first time it's asked for; never one that says who the person is. */
  async solo(accountId: string): Promise<Uint8Array> {
    const name = soloName(accountId);
    const blob = await this.store.secrets.get(name);
    const had = blob && fromBase64Url(await this.secrets.open(name, blob, "other"));
    if (had?.length === ROOT_BYTES) return had;
    const key = newRoot();
    await this.secrets.put(name, toBase64Url(key), "other");
    return key;
  }

  /** Every epoch's `R` this Mac holds for the account but `keep` (signing out: none kept, nor a phone's own key). */
  async forget(accountId: string, keep?: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return;
    if (keep === undefined && (await this.store.secrets.has(soloName(accountId)))) {
      if (signal?.aborted) return;
      await this.secrets.delete(soloName(accountId), "other");
    }
    if (signal?.aborted) return;
    const prefix = `${PREFIX}${accountId}:`;
    for (const name of await this.store.secrets.names()) {
      if (signal?.aborted) return;
      if (!name.startsWith(prefix) || (keep !== undefined && name === rootName(accountId, keep))) continue;
      this.release(name);
      await this.secrets.delete(name, "other");
    }
  }
}

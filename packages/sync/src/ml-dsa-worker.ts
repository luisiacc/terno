import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

/**
 * Plan 320 §4.1 (the post-quantum review, A5): ML-DSA-65 signing off the backend's loop where WebCrypto has no ML-DSA
 * (the web build's browsers). noble's pure-JS signing costs ~10 ms with rejection sampling's tail past 60 ms; in a
 * dedicated worker that's the worker's time, and the backend awaits a message. The worker expands a key from its seed
 * once (keygen there, so the secret key never leaves it) and signs with it by number.
 *
 * Imports nothing but noble and uses only erasable TypeScript, so Node can load this file in a `worker_threads` worker as
 * it is (the sign gate does), and a bundler as a module worker's entry.
 */

/** one end of a message channel: a dedicated worker's own scope, or its `Worker` seen from the host */
export interface SignerPort {
  postMessage(value: unknown): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
}

/**
 * `drop`: plan 376 (Astra's review of step 5, 3), a key let go: its expanded secret is wiped and forgotten.
 * `entropy`: plan 376, 32 fresh random bytes for the hedged signature, from the host, for a worker with no `crypto` of its
 * own (a phone's worklet runtime); without them the worker draws its own
 */
type Request = { id: number; seed: Uint8Array } | { id: number; key: number; message: Uint8Array; entropy?: Uint8Array } | { id: number; drop: number };
type Reply = { id: number; key?: number; publicKey?: Uint8Array; signature?: Uint8Array; error?: string };
/** plan 376: the port's own word that the worker is gone, and nothing asked will be answered */
type Fault = { fault: true };

/** The worker's side: listens on its scope for keys to expand and messages to sign. */
export function mlDsaWorkerMain(port: SignerPort): void {
  const keys = new Map<number, Uint8Array>();
  let next = 1;
  port.addEventListener("message", ({ data }) => {
    const r = data as Request;
    try {
      if ("seed" in r) {
        const { publicKey, secretKey } = ml_dsa65.keygen(r.seed);
        r.seed.fill(0);
        const key = next++;
        keys.set(key, secretKey);
        port.postMessage({ id: r.id, key, publicKey } satisfies Reply);
        return;
      }
      if ("drop" in r) {
        keys.get(r.drop)?.fill(0);
        keys.delete(r.drop);
        port.postMessage({ id: r.id } satisfies Reply);
        return;
      }
      const secretKey = keys.get(r.key);
      if (!secretKey) throw new Error("no such key");
      const signature = r.entropy ? ml_dsa65.sign(r.message, secretKey, { extraEntropy: r.entropy }) : ml_dsa65.sign(r.message, secretKey);
      r.entropy?.fill(0);
      port.postMessage({ id: r.id, signature } satisfies Reply);
    } catch (error) {
      port.postMessage({ id: r.id, error: error instanceof Error ? error.message : String(error) } satisfies Reply);
    }
  });
}

/** a key the worker holds: its public half, and signing by message */
export interface MlDsaWorkerKey {
  readonly publicKey: Uint8Array;
  sign(message: Uint8Array): Promise<Uint8Array>;
  /** the worker wipes and forgets it (its epoch dropped, the account signed out); signing with it fails after */
  release(): Promise<void>;
}

/** The backend's side of one signing worker: any number of keys (one per epoch derived in this run, a handful at most). */
export class MlDsaWorker {
  private readonly port: SignerPort;
  private readonly pending = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void }>();
  private next = 1;
  private stopped = false;

  /** `stopped`: told once, when the worker says it's gone (its keys with it); asks after that fail at once */
  constructor(port: SignerPort, stopped?: () => void) {
    this.port = port;
    port.addEventListener("message", ({ data }) => {
      if ((data as Fault | null)?.fault === true) {
        if (this.stopped) return;
        this.stopped = true;
        // what was asked fails first: an observer that throws must not leave it waiting (Astra's review of step 5, 5)
        const waiting = [...this.pending.values()];
        this.pending.clear();
        for (const w of waiting) w.reject(new Error("ML-DSA worker: the worker stopped"));
        try { stopped?.(); } catch { /* the observer's own failure; the worker is stopped either way */ }
        return;
      }
      const reply = data as Reply;
      const waiting = this.pending.get(reply.id);
      if (!waiting) return;
      this.pending.delete(reply.id);
      if (reply.error !== undefined) waiting.reject(new Error(`ML-DSA worker: ${reply.error}`));
      else waiting.resolve(reply);
    });
  }

  private ask(request: { seed: Uint8Array } | { key: number; message: Uint8Array; entropy: Uint8Array } | { drop: number }): Promise<Reply> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      if (this.stopped) { reject(new Error("ML-DSA worker: the worker stopped")); return; }
      this.pending.set(id, { resolve, reject });
      this.port.postMessage({ id, ...request });
    });
  }

  /** the key from its 32-byte seed (a copy goes to the worker; the caller wipes its own) */
  async key(seed: Uint8Array): Promise<MlDsaWorkerKey> {
    const reply = await this.ask({ seed: new Uint8Array(seed) });
    const key = reply.key!;
    return {
      publicKey: reply.publicKey!,
      // the signature's randomness from here, where there is a CSPRNG (plan 376: a phone's worker runtime has none)
      sign: async (message) => (await this.ask({ key, message, entropy: crypto.getRandomValues(new Uint8Array(32)) })).signature!,
      // a stopped worker took its keys with it
      release: async () => {
        await this.ask({ drop: key }).catch(() => {});
      },
    };
  }
}

/**
 * Plan 587: the speech models someone added, in `<profile>/speech/`. A download goes to a private file beside its place,
 * is measured and hashed as it comes, and is renamed only when it is exactly the file the catalogue names; cut off,
 * cancelled or wrong, it is deleted. Apart from Electron, so it's tested in Node.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { SPEECH_PACKS, speechPack, speechPackFile, speechPackUrl, type SpeechPack, type SpeechPackResult } from "@terno/core/speech";

export interface SpeechPacksDeps {
  dir: string;
  fetch(url: string, init: { signal: AbortSignal; credentials: "omit" }): Promise<Response>;
  onProgress(id: string, received: number): void;
  /** nothing came for this long: the connection is given up */
  stallMs?: number;
}

const STALL_MS = 30_000;
/** a page is told of progress this many times over a download */
const STEPS = 100;

export class SpeechPacks {
  private readonly running = new Map<string, { abort: AbortController; result: Promise<SpeechPackResult> }>();
  private swept = false;

  constructor(private readonly deps: SpeechPacksDeps) {}

  async list(): Promise<string[]> {
    const files = new Set(await readdir(this.deps.dir).catch(() => []));
    // what a crash left half-written, once a run (nothing of this run is there yet)
    if (!this.swept && !this.running.size) {
      this.swept = true;
      for (const f of files) if (f.endsWith(".part")) void rm(join(this.deps.dir, f), { force: true }).catch(() => {});
    }
    return SPEECH_PACKS.filter((p) => files.has(speechPackFile(p))).map((p) => p.id);
  }

  /** Asked twice, one download. */
  get(id: string): Promise<SpeechPackResult> {
    const under = this.running.get(id);
    if (under) return under.result;
    const pack = speechPack(id);
    if (!pack) return Promise.resolve("failed");
    const abort = new AbortController();
    const result = this.download(pack, abort).finally(() => this.running.delete(id));
    this.running.set(id, { abort, result });
    return result;
  }

  cancel(id: string): void {
    this.running.get(id)?.abort.abort();
  }

  /** the app is quitting */
  stop(): void {
    for (const { abort } of this.running.values()) abort.abort();
  }

  async remove(id: string): Promise<boolean> {
    const pack = speechPack(id);
    if (!pack) return false;
    return rm(join(this.deps.dir, speechPackFile(pack)), { force: true }).then(() => true, () => false);
  }

  async read(id: string): Promise<ArrayBuffer | null> {
    const pack = speechPack(id);
    if (!pack) return null;
    const file = await readFile(join(this.deps.dir, speechPackFile(pack))).catch(() => null);
    // cut short on the disk since: not a model
    if (!file || file.byteLength !== pack.bytes) return null;
    return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
  }

  private async download(pack: SpeechPack, abort: AbortController): Promise<SpeechPackResult> {
    const { dir } = this.deps;
    const temp = join(dir, `${pack.id}-${randomUUID()}.part`);
    const { signal } = abort;
    let stalled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ((stalled = true), abort.abort()), this.deps.stallMs ?? STALL_MS);
    };
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const file = await open(temp, "wx", 0o600);
      const hash = createHash("sha256");
      let received = 0;
      try {
        alive();
        let reader: ReadableStreamDefaultReader<Uint8Array>;
        try {
          const res = await this.deps.fetch(speechPackUrl(pack), { signal, credentials: "omit" });
          if (!res.ok || !res.body) return "offline";
          reader = res.body.getReader();
        } catch {
          return signal.aborted && !stalled ? "cancelled" : "offline";
        }
        let told = 0;
        for (;;) {
          let piece: ReadableStreamReadResult<Uint8Array>;
          try {
            piece = await reader.read();
          } catch {
            return signal.aborted && !stalled ? "cancelled" : "offline";
          }
          if (piece.done) break;
          alive();
          received += piece.value.byteLength;
          // more than it should be: never written past its size
          if (received > pack.bytes) {
            abort.abort();
            return "damaged";
          }
          hash.update(piece.value);
          await file.write(piece.value);
          const step = Math.floor((received / pack.bytes) * STEPS);
          if (step > told) {
            told = step;
            this.deps.onProgress(pack.id, received);
          }
        }
        if (received !== pack.bytes) return received < pack.bytes ? "offline" : "damaged";
        if (hash.digest("hex") !== pack.sha256) return "damaged";
        await file.sync();
      } finally {
        clearTimeout(timer);
        await file.close();
      }
      if (signal.aborted) return "cancelled";
      await rename(temp, join(dir, speechPackFile(pack)));
      return "done";
    } catch (e) {
      return (e as NodeJS.ErrnoException)?.code === "ENOSPC" ? "space" : "failed";
    } finally {
      await rm(temp, { force: true }).catch(() => {});
    }
  }
}

import type { RpcLike } from "@terno/client/rpc";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useClient } from "../client-context";

/**
 * Plan 385 §5: a signature's pictures, as images the screen can show (data: URIs of their stored bytes). Read only for the
 * screen that shows them (a signature's page, the composer) and let go with it: nothing is kept for the app.
 */
export class SignaturePictures {
  private readonly uris = new Map<string, string | null>();
  private readonly reading = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private closed = false;

  constructor(private readonly rpc: RpcLike) {}

  /** the picture's image; undefined while it's read, null when it couldn't be */
  uri(hash: string): string | null | undefined {
    return this.uris.get(hash);
  }

  /** each one not read yet is read, once */
  want(hashes: readonly string[]): void {
    for (const hash of hashes) if (!this.uris.has(hash) && !this.reading.has(hash)) this.read(hash);
  }

  /** a picture just kept here is shown from its own bytes, never read back */
  seed(hash: string, mime: string, base64: string): void {
    this.set(hash, `data:${mime};base64,${base64}`);
  }

  /** the screen is shown (again) */
  open(): void {
    this.closed = false;
  }

  /** the screen went: what was read is let go, and nothing read after it is kept */
  close(): void {
    this.closed = true;
    this.uris.clear();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get snapshot(): number {
    return this.version;
  }

  private read(hash: string): void {
    this.reading.add(hash);
    void this.rpc.call("signatures.image", { hash }).then(
      (img) => this.set(hash, img ? `data:${img.mime};base64,${img.dataBase64}` : null),
      () => this.set(hash, null),
    ).finally(() => this.reading.delete(hash));
  }

  private set(hash: string, uri: string | null): void {
    if (this.closed) return;
    this.uris.set(hash, uri);
    this.version++;
    for (const l of this.listeners) l();
  }
}

/** The pictures a screen shows, read while it's open (`hashes`: the ones it shows now). */
export function useSignaturePictures(hashes: readonly string[]): SignaturePictures {
  const client = useClient();
  const [pictures] = useState(() => new SignaturePictures(client));
  useSyncExternalStore(useCallback((l: () => void) => pictures.subscribe(l), [pictures]), () => pictures.snapshot);
  const key = hashes.join(",");
  useEffect(() => {
    pictures.open();
    return () => pictures.close();
  }, [pictures]);
  useEffect(() => {
    if (key) pictures.want(key.split(","));
  }, [pictures, key]);
  return pictures;
}

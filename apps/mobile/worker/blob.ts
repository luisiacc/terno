/**
 * A Blob of bytes for a worker runtime, which has none: postal-mime gathers a part's decoded chunks in one and reads it
 * back with `arrayBuffer()` (its chunk writer and pass-through decoder). Bytes, views, strings and other Blobs; no
 * streams or object URLs.
 */
export class BytesBlob {
  readonly type: string;
  private readonly bytes: Uint8Array;

  constructor(parts: readonly unknown[] = [], options: { type?: string } = {}) {
    this.type = options.type ?? "";
    const chunks = parts.map((part): Uint8Array => {
      if (part instanceof BytesBlob) return part.bytes;
      if (part instanceof ArrayBuffer) return new Uint8Array(part);
      if (ArrayBuffer.isView(part)) return new Uint8Array(part.buffer, part.byteOffset, part.byteLength);
      return new TextEncoder().encode(String(part));
    });
    this.bytes = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
    let at = 0;
    for (const chunk of chunks) {
      this.bytes.set(chunk, at);
      at += chunk.byteLength;
    }
  }

  get size(): number {
    return this.bytes.byteLength;
  }

  get [Symbol.toStringTag](): string {
    return "Blob";
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    return this.bytes.slice().buffer;
  }


  async text(): Promise<string> {
    return new TextDecoder().decode(this.bytes);
  }

  slice(start = 0, end = this.bytes.byteLength, type = ""): BytesBlob {
    return new BytesBlob([this.bytes.slice(start, end)], { type });
  }
}

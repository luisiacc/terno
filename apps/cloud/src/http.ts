import type { CloudError } from "@terno/cloud-protocol";

const NO_STORE = { "cache-control": "no-store", "content-type": "application/json; charset=utf-8" };

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: NO_STORE });
}

/** A refusal the app words itself (cloud-protocol's errorResponse), thrown anywhere in a handler. */
export class Refusal extends Error {
  constructor(
    readonly error: CloudError,
    readonly status: number,
    readonly until?: number,
    /** plan 320 §5.2: the server's clock, on `clock` */
    readonly time?: number,
    /** plan 320 §4.4: the account's current epoch, on `not_member` */
    readonly epoch?: number,
    /** plan 320 §4.7 item 5: on `pairing_busy`, the install showing the code */
    readonly extra?: { opener: string },
  ) {
    super(error);
    this.name = "Refusal";
  }

  response(): Response {
    return json(this.body(), this.status);
  }

  /** errorResponse's shape */
  body(): { error: CloudError; until?: number; time?: number; epoch?: number; opener?: string } {
    return { error: this.error, ...(this.until === undefined ? {} : { until: this.until }), ...(this.time === undefined ? {} : { time: this.time }), ...(this.epoch === undefined ? {} : { epoch: this.epoch }), ...(this.extra ?? {}) };
  }
}

/** Reads a body up to `max` bytes, whatever the client claims its length is. */
export async function readCapped(req: Request, max: number): Promise<Uint8Array> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > max) throw new Refusal("too_large", 413);
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new Refusal("too_large", 413);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

/** A route's JSON body through its cloud-protocol schema; an empty body reads as `{}` (routes with nothing to say). */
export async function readJson<T>(req: Request, schema: Schema<T>, max = 16_384): Promise<T> {
  const raw = new TextDecoder().decode(await readCapped(req, max));
  let value: unknown = {};
  if (raw.trim()) {
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Refusal("bad_request", 400);
    }
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Refusal("bad_request", 400);
  return parsed.data;
}

/** The value of `Authorization: <scheme> <value>`, or null. */
export function credential(req: Request, scheme: string): string | null {
  const header = req.headers.get("authorization") ?? "";
  const prefix = `${scheme} `;
  if (!header.startsWith(prefix)) return null;
  const value = header.slice(prefix.length).trim();
  return value.length > 0 && value.length <= 512 ? value : null;
}

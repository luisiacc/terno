import { bytesBase64, SIGNATURE_IMAGES_PER } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { MailProvider, ProviderSignature } from "@terno/mail";
import { isPublicAddress, type IconTransport } from "./icons/transport";
import { sniffImage } from "./signatures";

/**
 * Plan 351 §2.8: an account's signature as its provider keeps it (Gmail
 * only), read on the user's click, with its pictures fetched here: through
 * the site-icons transport (public addresses only, checked at each
 * redirect, no credentials), `https:` only. The renderer prepares the
 * pictures, keeps them and reads the HTML through the schema.
 */

/** a picture as fetched, before it is scaled down to a signature's (an unresized logo is often a few MB; Gemini review) */
export const IMPORT_IMAGE_MAX = 4 * 1024 * 1024;
const IMPORT_IMAGE_TIMEOUT_MS = 10_000;
const REDIRECTS_MAX = 3;

export interface FetchedSignature {
  /** the provider's HTML, as it came */
  html: string;
  /** the pictures fetched, by the URL the HTML names them by */
  images: { url: string; mime: string; dataBase64: string }[];
  /** pictures named but not brought in (not https, too large, not an image, unreachable, no transport) */
  skipped: number;
}

/**
 * The account's own address's signature; none when that address has none (Astra review: an alias's work signature
 * never becomes a personal account's). Only an address Gmail doesn't list falls back to the primary one.
 */
export function pickSignature(list: readonly ProviderSignature[], email: string): ProviderSignature | null {
  const own = list.find((s) => s.email.toLowerCase() === email.toLowerCase()) ?? list.find((s) => s.primary) ?? null;
  return own && own.html.trim() !== "" ? own : null;
}

/** An IP written as the host ("1.2.3.4", "[::1]"): the transport's DNS check never sees it, so it is checked here. */
const literalIp = (host: string): string | null => (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) ? host : /^\[.*\]$/.test(host) ? host.slice(1, -1) : null);

const NAMED: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: "\u00a0" };
/** An attribute's character references read as a browser reads them (named, decimal, hex). */
const decodeAttr = (v: string) =>
  v.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (whole, ref: string) => {
    if (ref[0] === "#") {
      const n = ref[1] === "x" || ref[1] === "X" ? Number.parseInt(ref.slice(2), 16) : Number(ref.slice(1));
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    return NAMED[ref.toLowerCase()] ?? whole;
  });

/**
 * The URLs a signature's pictures are named by, once each, in order: each <img>'s own src attribute (never data-src,
 * whatever the order of its attributes, a ">" inside a quoted value read as text: Gemini review), trimmed as a
 * browser trims it.
 */
export function imageUrls(html: string): string[] {
  const out = new Set<string>();
  for (const tag of html.matchAll(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>?/gi)) {
    for (const a of tag[1]!.matchAll(/(?:^|\s)([^\s=/"'>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      if (a[1]!.toLowerCase() !== "src") continue;
      const raw = decodeAttr(a[2] ?? a[3] ?? a[4] ?? "").trim();
      if (raw) out.add(raw);
      break;
    }
  }
  return [...out];
}

/** One picture, following at most REDIRECTS_MAX redirects, each hop through the transport; null when it can't be had. */
async function fetchImage(transport: IconTransport, url: string, signal: AbortSignal): Promise<Uint8Array | null> {
  let at: URL;
  try {
    at = new URL(url);
  } catch {
    return null;
  }
  for (let hop = 0; hop <= REDIRECTS_MAX; hop++) {
    if (at.protocol !== "https:") return null;
    // a literal address (at the start or after a redirect) is public, or nothing is asked of it (Astra review)
    const ip = literalIp(at.hostname);
    if (ip !== null && !isPublicAddress(ip)) return null;
    const res = await transport.get({ url: at, accept: "image/png,image/jpeg,image/gif,image/webp", maxBytes: IMPORT_IMAGE_MAX, timeoutMs: IMPORT_IMAGE_TIMEOUT_MS, signal }).catch(() => null);
    if (!res) return null;
    if (res.status >= 300 && res.status < 400 && res.location) {
      try {
        at = new URL(res.location, at);
      } catch {
        return null;
      }
      continue;
    }
    if (res.status !== 200 || !res.bytes || res.tooLarge || !sniffImage(res.bytes)) return null;
    return res.bytes;
  }
  return null;
}

export async function fetchSignature(o: { provider: MailProvider; email: string; sendAs?: string; transport: IconTransport | null; signal: AbortSignal }): Promise<FetchedSignature | null> {
  if (!o.provider.signatures) throw new RpcError("BAD_REQUEST", L("signatures.error.importUnsupported"));
  const list = await o.provider.signatures({ signal: o.signal });
  const chosen = o.sendAs ? list.find((s) => !s.primary && s.email.toLowerCase() === o.sendAs!.toLowerCase() && s.html.trim()) : pickSignature(list, o.email);
  if (!chosen) return null;
  // data: pictures are in the HTML already: the renderer reads them (Astra review)
  const urls = imageUrls(chosen.html).filter((u) => !/^data:/i.test(u));
  const images: FetchedSignature["images"] = [];
  let skipped = 0;
  for (const url of urls) {
    o.signal.throwIfAborted();
    const bytes = images.length < SIGNATURE_IMAGES_PER && o.transport ? await fetchImage(o.transport, url, o.signal) : null;
    // its type by its bytes: the renderer keeps a PNG's transparency and a GIF's frames (Codex code review round 2 #6)
    if (bytes) images.push({ url, mime: sniffImage(bytes)!, dataBase64: bytesBase64(bytes) });
    else skipped++;
  }
  return { html: chosen.html, images, skipped };
}

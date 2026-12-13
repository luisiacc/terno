/**
 * How the icon fetcher reaches a site (plan 22). One GET, no redirects
 * followed (the fetcher checks every hop), no cookies, no referrer, no
 * credentials, the body read up to a cap. The Node host's implementation is
 * node-transport.ts; tests and backend-dev pass their own.
 */
export interface IconRequest {
  url: URL;
  accept: string;
  /** a body longer than this is not read: `tooLarge` */
  maxBytes: number;
  timeoutMs: number;
  signal: AbortSignal;
}

export interface IconResponse {
  status: number;
  /** a redirect's Location, as sent */
  location: string | null;
  /** null for redirects and errors, and when the body was too large */
  bytes: Uint8Array | null;
  tooLarge: boolean;
}

export interface IconTransport {
  get(request: IconRequest): Promise<IconResponse>;
}

/** Couldn't talk to the site: retried once the network changes (never cached as "no icon"), except a timeout twice in a row. */
export class IconNetworkError extends Error {
  constructor(
    readonly kind: "timeout" | "network" | "address",
    message: string,
  ) {
    super(message);
    this.name = "IconNetworkError";
  }
}

/** Every request looks like any browser's and says nothing about the user. */
export const ICON_HEADERS = {
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  "accept-language": "en",
  "accept-encoding": "identity",
} as const;

const v4 = (ip: string): number[] | null => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
};

function publicV4([a, b, c]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127 || a! >= 224) return false;
  if (a === 100 && b! >= 64 && b! <= 127) return false; // CGNAT (Tailscale and carriers)
  if (a === 169 && b === 254) return false;
  if (a === 172 && b! >= 16 && b! <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

/**
 * An IPv6 address's eight 16-bit groups, whatever its spelling (compressed or not, leading zeros, an IPv4 tail; plan 445:
 * Java writes loopback as `0:0:0:0:0:0:0:1`); null when it isn't one.
 */
function v6(text: string): number[] | null {
  let s = text;
  let tail: number[] = [];
  const dotted = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (dotted) {
    const four = v4(dotted[1]!);
    if (!four) return null;
    tail = [(four[0]! << 8) | four[1]!, (four[2]! << 8) | four[3]!];
    s = s.slice(0, -dotted[1]!.length);
    if (!s.endsWith(":")) return null;
    if (!s.endsWith("::")) s = s.slice(0, -1);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const read = (part: string): number[] | null => {
    if (part === "") return [];
    const groups = part.split(":");
    if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
    return groups.map((g) => Number.parseInt(g, 16));
  };
  const head = read(halves[0]!);
  const rest = halves.length === 2 ? read(halves[1]!) : [];
  if (!head || !rest) return null;
  const given = head.length + rest.length + tail.length;
  if (halves.length === 2 ? given > 7 : given !== 8) return null;
  return [...head, ...Array<number>(8 - given).fill(0), ...rest, ...tail];
}

const embedded = (g: number[], at: number): number[] => [g[at]! >> 8, g[at]! & 255, g[at + 1]! >> 8, g[at + 1]! & 255];

/**
 * Whether an address is on the public internet: a sender's domain must never make Terno probe this device, its LAN, a
 * VPN or a carrier's private range. IPv6 is read as numbers, never as text, so no spelling slips past (plan 445).
 */
export function isPublicAddress(ip: string): boolean {
  const four = v4(ip);
  if (four) return publicV4(four);
  const text = ip.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0]!;
  if (!text.includes(":")) return false;
  const g = v6(text);
  if (!g) return false;
  const zeros = (n: number) => g.slice(0, n).every((x) => x === 0);
  // IPv4-mapped (::ffff:a.b.c.d), its translated form (::ffff:0:a.b.c.d) and NAT64's well-known prefix (64:ff9b::/96):
  // the IPv4 address inside decides
  if (zeros(5) && g[5] === 0xffff) return publicV4(embedded(g, 6));
  if (zeros(4) && g[4] === 0xffff && g[5] === 0) return publicV4(embedded(g, 6));
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return publicV4(embedded(g, 6));
  // 6to4 (2002::/16) carries one too
  if (g[0] === 0x2002) return publicV4(embedded(g, 1));
  // unspecified, loopback and the old IPv4-compatible form (the first 96 bits zero)
  if (zeros(6)) return false;
  const first = g[0]!;
  if ((first & 0xfe00) === 0xfc00) return false; // unique local fc00::/7
  if ((first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0) return false; // link-local fe80::/10, site-local fec0::/10
  if ((first & 0xff00) === 0xff00) return false; // multicast
  if (first === 0x64 && g[1] === 0xff9b && g[2] === 1) return false; // NAT64 for local use, 64:ff9b:1::/48
  if (first === 0x2001 && g[1] === 0x0db8) return false; // documentation
  if (first === 0x2001 && g[1] === 0) return false; // Teredo
  if (first === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return false; // discard 100::/64
  if (first === 0) return false; // the rest of ::/16 is reserved
  return true;
}

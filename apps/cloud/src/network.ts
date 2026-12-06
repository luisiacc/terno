/** Plan 340: pure, no imports, so the tests use it without the Worker's types. */

/**
 * The network an address belongs to: IPv4 as is, IPv6 by its /64 (one household or phone has the whole prefix, so each
 * address of it would otherwise be a network of its own: plan 340, Codex's code review, 8).
 */
export function networkOf(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = ip.includes("::") ? (tail ? tail.split(":") : []) : [];
  const groups = ip.includes("::") ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/**
 * Every response's headers (plan 97, Codex 2): assets and the Worker's own alike, so nothing goes out without
 * them. The site runs one same-origin script and no inline script; JSON-LD is data, which CSP doesn't execute.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join("; ");

const PERMISSIONS = ["camera", "microphone", "geolocation", "payment", "usb", "interest-cohort", "browsing-topics", "clipboard-read", "display-capture"].map((p) => `${p}=()`).join(", ");

/** Only the production host is indexed: a preview or workers.dev URL never competes with terno.app. */
export const PRODUCTION_HOST = "terno.app";

import { isTarget } from "./download";
import { versionedMedia } from "./media";

export function secure(res: Response, url: URL): Response {
  const out = new Response(res.body, res);
  const h = out.headers;
  h.set("Content-Security-Policy", CSP);
  h.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  h.set("X-Content-Type-Options", "nosniff");
  // frame-ancestors 'none' already forbids framing; this says the same to browsers that predate CSP level 2
  h.set("X-Frame-Options", "DENY");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("Permissions-Policy", PERMISSIONS);
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  if (url.hostname !== PRODUCTION_HOST) h.set("X-Robots-Tag", "noindex");
  const path = url.pathname;
  const cacheable = res.ok || res.status === 304;
  // Plan 361 (Codex #8): point crawlers fetching a Markdown mirror to its canonical HTML article
  const mdBlog = res.ok ? /^\/blog\/([a-z0-9-]+)\.md$/.exec(path) : null;
  if (mdBlog) h.set("Link", `<https://${PRODUCTION_HOST}/blog/${mdBlog[1]}/>; rel="canonical"`);
  // a download's redirect is the Worker's to refresh (its lookup is cached on its own); the Linux page is a page
  if (path.startsWith("/api/") || isTarget(path)) h.set("Cache-Control", "no-store");
  else if (path.startsWith("/assets/") || (cacheable && versionedMedia(url))) h.set("Cache-Control", "public, max-age=31536000, immutable");
  else if (cacheable && (path.startsWith("/shots/") || path === "/og.jpg")) h.set("Cache-Control", "public, max-age=86400");
  else if (res.ok) h.set("Cache-Control", "public, max-age=0, must-revalidate");
  return out;
}

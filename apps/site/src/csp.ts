import { PRODUCTION_HOST } from "./paths";

/** Cloudflare Web Analytics' script (web-analytics.ts adds it), and where it reports when the snippet is ours */
export const BEACON_SCRIPT = "https://static.cloudflareinsights.com/beacon.min.js";
export const BEACON_REPORTS = "https://cloudflareinsights.com";

/** whether `host` is the live site, the only one whose views are counted */
export const measured = (host: string) => host === PRODUCTION_HOST;

/**
 * The Content-Security-Policy for a host (plan 97, Codex 2): the site's own script and no inline script; JSON-LD is
 * data, which CSP doesn't execute. The live site also allows Cloudflare Web Analytics' one script and where it reports
 * (plan 503); no other host does.
 */
export const csp = (host: string) =>
  [
    "default-src 'self'",
    `script-src 'self'${measured(host) ? ` ${BEACON_SCRIPT}` : ""}`,
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self'${measured(host) ? ` ${BEACON_REPORTS}` : ""}`,
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "object-src 'none'",
  ].join("; ");

/**
 * Plan 503: Cloudflare Web Analytics counts terno.app's page views. Its snippet is added by our own script and only on
 * the live site, so a preview, a local build and Terno Pro's server (another host of the same Cloudflare zone, which
 * the dashboard's automatic setup would also reach) never load it. The privacy page's "This website" section says what
 * it sends; nothing here is the app's.
 */
import { BEACON_SCRIPT, measured } from "./csp";

/** the site's token (dashboard → Web Analytics → terno.app → Manage site): it names the site and isn't secret */
export const WEB_ANALYTICS_TOKEN = "ed442cc93dbe4ac0b7c265850051a6ed";

/** Cloudflare's own snippet, as an element: the script finds its token by the `data-cf-beacon` attribute */
export function addWebAnalytics(doc: Document, host: string): void {
  if (!measured(host)) return;
  const script = doc.createElement("script");
  script.type = "module";
  script.src = BEACON_SCRIPT;
  script.dataset.cfBeacon = JSON.stringify({ token: WEB_ANALYTICS_TOKEN });
  doc.body.append(script);
}

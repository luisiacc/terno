/**
 * Plan 301: the admin's HTML. Everything shown passes through `esc` (text and quoted attributes alike); links are built
 * from fixed paths with encoded parameters (`href`). No script anywhere: the CSP forbids it.
 */

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Text or an attribute value, safe inside quotes. */
export function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ESCAPES[ch]!);
}

/** Markup already escaped, built by these helpers. */
export class Html {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

/** A template whose values are escaped unless they're `Html` (or arrays of it). */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Html {
  let out = strings[0]!;
  values.forEach((v, i) => {
    out += render(v) + strings[i + 1]!;
  });
  return new Html(out);
}

function render(v: unknown): string {
  if (v instanceof Html) return v.value;
  if (Array.isArray(v)) return v.map(render).join("");
  if (v === null || v === undefined || v === false) return "";
  return esc(v);
}

/** The admin's pages: a link is only ever to one of these (plan 305: the login's `next` too). */
export const ADMIN_PAGES = ["/admin", "/admin/account", "/admin/claim", "/admin/log", "/admin/usage", "/admin/usage/account", "/admin/plans"] as const;
export type AdminPage = (typeof ADMIN_PAGES)[number];

/** A link inside the admin: a fixed path and its parameters, encoded. */
export function href(path: AdminPage, params: Record<string, string | number | undefined> = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
  const query = q.toString();
  return query ? `${path}?${query}` : path;
}

const fmtDate = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
const fmtTime = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", hour12: false });

export const day = (ms: number | null | undefined): string => (ms ? fmtDate.format(ms) : "—");
export const time = (ms: number | null | undefined): string => (ms ? `${fmtTime.format(ms)} UTC` : "—");
export const dollars = (micros: number): string => `$${(micros / 1_000_000).toFixed(2)}`;

/** The response headers every admin page carries. */
export const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  // nothing leaves the site; within it, a form's Origin is sent (no-referrer makes a browser send "Origin: null",
  // which the origin check refuses)
  "referrer-policy": "same-origin",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
} as const;

const STYLE = `
:root{color-scheme:light dark;--on-accent:#fff;--bg:#fff;--fg:#1d1d1f;--muted:#6e6e73;--line:#e5e5ea;--soft:#f5f5f7;--accent:#0a66d8;--bad:#c4271c;--good:#1a7f37;--warn:#9a6700;--series:#2a78d6}
@media (prefers-color-scheme:dark){:root{--on-accent:#0b1726;--bg:#1c1c1e;--fg:#f5f5f7;--muted:#a1a1a6;--line:#38383a;--soft:#2c2c2e;--accent:#4aa3ff;--bad:#ff6b5e;--good:#4cc76a;--warn:#e3b341;--series:#3987e5}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif}
header{display:flex;align-items:center;gap:20px;padding:14px 28px;border-bottom:1px solid var(--line)}
header strong{font-size:15px}
header nav{display:flex;gap:16px}
main{max-width:1080px;margin:0 auto;padding:24px 28px 64px}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
h1{font-size:22px;margin:0 0 4px}
h2{font-size:15px;margin:32px 0 8px}
p{margin:6px 0}
.muted{color:var(--muted)}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:8px 10px 8px 0;border-bottom:1px solid var(--line);vertical-align:top}
th{font-weight:500;color:var(--muted);font-size:12.5px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:16px 0}
.stat{background:var(--soft);border-radius:10px;padding:12px 14px}
.stat b{display:block;font-size:22px;font-weight:600}
.pill{display:inline-block;border-radius:999px;padding:1px 8px;font-size:12px;background:var(--soft)}
.good{color:var(--good)}.bad{color:var(--bad)}.warn{color:var(--warn)}
.notice{border-radius:10px;padding:10px 14px;background:var(--soft);margin:12px 0}
.notice.bad{color:inherit;border-left:3px solid var(--bad)}
.notice.good{color:inherit;border-left:3px solid var(--good)}
form.search{display:flex;gap:8px;margin:12px 0 4px}
input,select,textarea{font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:7px 10px}
form.search input{flex:1}
button{font:inherit;border:1px solid var(--line);background:var(--soft);color:inherit;border-radius:8px;padding:7px 14px;cursor:pointer}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
button.danger{color:var(--bad)}
.actions{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}
details.action{border:1px solid var(--line);border-radius:10px;padding:10px 14px}
details.action summary{cursor:pointer;font-weight:500}
details.action form{display:grid;gap:8px;margin-top:10px}
details.action label{display:grid;gap:4px;font-size:12.5px;color:var(--muted)}
details.action label.inline{display:flex;align-items:center;gap:8px}
details.action fieldset{border:1px solid var(--line);border-radius:8px;display:grid;gap:8px;padding:8px 10px}
details.action legend{font-size:12.5px;color:var(--muted);padding:0 4px}
.hint{color:var(--muted);font-size:12.5px;font-weight:400}
button.small{padding:4px 10px;font-size:12.5px;white-space:nowrap}
section.plan .actions{grid-template-columns:1fr;gap:8px}
section.plan details.action form:not(.inline){max-width:520px}
.how{background:var(--soft);border-radius:10px;padding:10px 16px;margin:12px 0 8px}
.how ul{margin:0;padding-left:18px;display:grid;gap:2px}
section.plan{border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin:16px 0}
section.plan.new{border-style:dashed;padding:6px 8px}
section.plan.new details.action{border:0}
.plan-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.plan-head h2{margin:0;font-size:17px;display:flex;align-items:center;gap:8px}
.moves{display:flex;gap:6px}
dl.facts{display:grid;grid-template-columns:max-content 1fr;gap:6px 18px;margin:12px 0}
dl.facts dt{color:var(--muted)}
dl.facts dd{margin:0}
.sale{margin:4px 0 12px}
form.inline{display:flex;align-items:center;gap:10px;margin:0}
details.action form.inline{display:flex;margin-top:8px;justify-content:space-between}
details.action.quiet{display:inline-block;border:0;padding:0}
details.action.quiet summary{font-weight:400;color:var(--bad)}
.steps p,.steps ol{margin:8px 0 0}
.steps ol{padding-left:18px}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
th.num{text-align:right}
td,th{padding-right:14px}
.stats.usage{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.stat b.name{font-size:16px;line-height:1.6;overflow-wrap:anywhere}
.small{font-size:12px}
.nowrap{white-space:nowrap}
.stat small{display:block;color:var(--muted);font-size:12.5px;margin-top:2px}
.bar-head{display:flex;align-items:baseline;justify-content:space-between;gap:16px;flex-wrap:wrap;margin:8px 0 4px}
.bar-head h1{margin:0}
.switch{display:inline-flex;gap:2px;padding:2px;border-radius:9px;background:var(--soft)}
.switch a{padding:4px 12px;border-radius:7px;color:var(--fg)}
.switch a[aria-current]{background:var(--bg);box-shadow:0 0 0 1px var(--line);font-weight:500}
.switch a:hover{text-decoration:none}
.months{display:inline-flex;align-items:center;gap:10px}
.months a{padding:2px 8px;border-radius:6px}
.months .off{color:var(--muted);padding:2px 8px;opacity:.5}
.charts{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,400px),1fr));gap:24px;margin:8px 0}
.charts h2{margin:16px 0 2px}
.chart{margin:0;overflow-x:auto}
.chart svg{display:block;width:100%;min-width:340px;height:auto}
.chart text{font:11px -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;fill:var(--muted)}
.chart text.now{fill:var(--fg);font-weight:600}
.chart text.value{fill:var(--fg);font-weight:600;font-variant-numeric:tabular-nums}
.chart .grid{stroke:var(--line);stroke-width:1}
.chart .axis{stroke:var(--muted);stroke-width:1;opacity:.6}
.chart .hit{fill:transparent}
.chart .bar{fill:var(--series);fill-opacity:.72}
.chart .col.now .bar,.chart .col:hover .bar{fill-opacity:1}
.chart .col:hover .hit{fill:var(--soft);fill-opacity:.6}
.chart .line{fill:none;stroke:var(--series);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.chart .dot{fill:var(--series);stroke:var(--bg);stroke-width:2}
.chart .col.now .dot,.chart .col:hover .dot{r:5}
.chart .ref{stroke:var(--muted);stroke-width:1.5;stroke-dasharray:5 4}
.chart .ref-label{fill:var(--muted)}
.share,.meter{display:inline-block;vertical-align:middle;width:72px;height:6px;border-radius:3px;background:var(--soft);overflow:hidden;margin-right:8px}
.share>span,.meter>span{display:block;height:100%;border-radius:3px;background:var(--series)}
.meter{width:120px}
.meter>span{background:var(--warn)}
.meter.full>span{background:var(--bad)}
.table-wrap{overflow-x:auto}
@media (max-width:640px){header{flex-wrap:wrap;padding:12px 16px}main{padding:16px 16px 48px}.stats.usage{grid-template-columns:1fr 1fr}.stat b{font-size:19px}}
`;

/** What a page function makes: its title and body; the response wraps them (`page`). */
export interface PageContent {
  title: string;
  body: Html;
}

/**
 * A whole page: the header, the title, and the body. `where` says whose data this is: this machine's, or (plan 302,
 * `pnpm admin:staging`) a deployed environment's, which the header marks so nobody mistakes one for the other.
 */
export function page({ title, body }: PageContent, where: string | null): string {
  const label = where ? html`<span class="pill bad">${where}'s data</span>` : html`<span class="muted">Local · Creem test mode</span>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Terno Pro admin${where ? ` · ${esc(where)}` : ""}</title><style>${STYLE}</style></head><body>${html`<header><strong>Terno Pro admin</strong><nav><a href="${href("/admin")}">Overview</a><a href="${href("/admin/usage")}">Usage</a><a href="${href("/admin/plans")}">Plans</a><a href="${href("/admin/log")}">Log</a></nav>${label}</header><main>${body}</main>`}</body></html>`;
}

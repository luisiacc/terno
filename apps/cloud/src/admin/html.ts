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

/** A link inside the admin: a fixed path and its parameters, encoded. */
export function href(path: "/admin" | "/admin/account" | "/admin/claim" | "/admin/log", params: Record<string, string | number | undefined> = {}): string {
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
:root{color-scheme:light dark;--bg:#fff;--fg:#1d1d1f;--muted:#6e6e73;--line:#e5e5ea;--soft:#f5f5f7;--accent:#0a66d8;--bad:#c4271c;--good:#1a7f37;--warn:#9a6700}
@media (prefers-color-scheme:dark){:root{--bg:#1c1c1e;--fg:#f5f5f7;--muted:#a1a1a6;--line:#38383a;--soft:#2c2c2e;--accent:#4aa3ff;--bad:#ff6b5e;--good:#4cc76a;--warn:#e3b341}}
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
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
button.danger{color:var(--bad)}
.actions{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}
details.action{border:1px solid var(--line);border-radius:10px;padding:10px 14px}
details.action summary{cursor:pointer;font-weight:500}
details.action form{display:grid;gap:8px;margin-top:10px}
details.action label{display:grid;gap:4px;font-size:12.5px;color:var(--muted)}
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
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Terno Pro admin${where ? ` · ${esc(where)}` : ""}</title><style>${STYLE}</style></head><body>${html`<header><strong>Terno Pro admin</strong><nav><a href="${href("/admin")}">Overview</a><a href="${href("/admin/log")}">Log</a></nav>${label}</header><main>${body}</main>`}</body></html>`;
}

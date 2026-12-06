/**
 * The Worker's own words (plan 298 §5): the sign-in code's mail and the page a browser lands on after paying, in English
 * and Spanish like the app. They're kept here, en and es side by side, rather than in @terno/i18n's catalogs: those are
 * the app's (580 KB for both languages) and this Worker would ship them for a handful of lines. Errors aren't worded
 * here: the app words cloud-protocol's codes itself.
 */

/** the page's title: the product's name, the same in every language */
const PAGE_TITLE = "Terno Pro";
export type Language = "en" | "es";

/** Spanish when the browser or app puts it first, English otherwise. */
export function languageOf(req: Request): Language {
  const first = (req.headers.get("accept-language") ?? "").split(",")[0]?.trim().toLowerCase() ?? "";
  return first.startsWith("es") ? "es" : "en";
}

const CODE_MAIL = {
  en: { subject: "Your Terno code", text: (code: string) => `Your Terno code is ${code}.\n\nIt works for 10 minutes. If you didn't ask for it, you can ignore this email.` },
  es: { subject: "Tu código de Terno", text: (code: string) => `Tu código de Terno es ${code}.\n\nSirve durante 10 minutos. Si no lo pediste, puedes ignorar este correo.` },
} as const;

export function codeMail(code: string, lang: Language): { subject: string; text: string } {
  return { subject: CODE_MAIL[lang].subject, text: CODE_MAIL[lang].text(code) };
}

const RETURN_PAGE = {
  en: {
    done: ["You're all set.", "Go back to Terno."],
    waiting: ["Your payment is being confirmed.", "Go back to Terno; it finishes there in a moment."],
  },
  es: {
    done: ["Todo listo.", "Vuelve a Terno."],
    waiting: ["Estamos confirmando tu pago.", "Vuelve a Terno; termina allí en un momento."],
  },
} as const;

/** A small page that says what happened and what to do next; nothing from the request is echoed. */
export function returnPage(lang: Language, paid: boolean): string {
  const copy = RETURN_PAGE[lang];
  const [lead, next] = paid ? copy.done : copy.waiting;
  return smallPage(lang, lead, `<p>${next}</p>`);
}

const HOME_PAGE = {
  en: { lead: "Terno's server for Pro", next: "Nothing to open here: Pro lives in the Terno app.", site: "Go to terno.app", staging: (when: string) => `Staging · deployed ${when}`, deployed: (when: string) => `Deployed ${when}` },
  es: { lead: "El servidor de Terno para Pro", next: "No hay nada que abrir aquí: Pro está en la app de Terno.", site: "Ir a terno.app", staging: (when: string) => `Staging · desplegado el ${when}`, deployed: (when: string) => `Desplegado el ${when}` },
} as const;

/**
 * Plan 302: what the address shows in a browser: what it is and where to go, and on a deployed environment which version
 * is serving (the deploy's id and time, from Cloudflare's version metadata), so a deploy can be seen to have landed (plan
 * 340: production's deploy waits for it too; staging says it's staging).
 */
export function homePage(lang: Language, version: { id: string; timestamp: string } | null, staging = false): string {
  const copy = HOME_PAGE[lang];
  const when = version ? new Intl.DateTimeFormat(lang === "es" ? "es" : "en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(version.timestamp)) : "";
  const meta = version ? `<p class="meta">${(staging ? copy.staging : copy.deployed)(`${when} UTC`)} · <code>${version.id.slice(0, 8)}</code></p>` : "";
  return smallPage(lang, copy.lead, `<p>${copy.next}</p><p><a href="https://terno.app">${copy.site}</a></p>${meta}`);
}

/** the Worker's pages: one centred message, light and dark */
function smallPage(lang: Language, lead: string, body: string): string {
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${PAGE_TITLE}</title>
<style>
:root { --bg: #ffffff; --fg: #1d1d1f; --muted: #6e6e73; }
@media (prefers-color-scheme: dark) { :root { --bg: #1c1c1e; --fg: #f5f5f7; --muted: #a1a1a6; } }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--fg);
  font: 15px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif; }
main { padding: 0 16px; text-align: center; }
h1 { font-size: 22px; font-weight: 600; margin: 0 0 6px; }
p { margin: 0; color: var(--muted); }
p + p { margin-top: 10px; }
a { color: #0a66d8; text-decoration: none; }
@media (prefers-color-scheme: dark) { a { color: #4aa3ff; } }
a:hover { text-decoration: underline; }
.meta { margin-top: 28px; font-size: 12.5px; }
code { font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; }
</style>
</head>
<body><main><h1>${lead}</h1>${body}</main></body>
</html>`;
}

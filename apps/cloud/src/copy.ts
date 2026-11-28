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
</style>
</head>
<body><main><h1>${lead}</h1><p>${next}</p></main></body>
</html>`;
}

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

/** What the return page knows: paid (or already confirmed) and still giving Pro, a payment still being confirmed, or nothing it can say. */
export type ReturnState = "done" | "waiting" | "unknown";
/** The tier bought, in words: the catalog's own (plain text), or null for the default Pro (worded here, as the app words it). */
export interface TierWords {
  name: string;
  benefits: readonly string[];
  /** the language the catalog had them in ("" for none): the list says so when it isn't the page's */
  lang: string;
}

/** the deep link the page's button opens: Terno comes forward on My Account (plan 343) */
const OPEN_TERNO = "terno://pro";
const SUPPORT = "support@terno.app";

const RETURN_PAGE = {
  en: {
    open: "Open Terno",
    done: {
      title: (name: string) => `Welcome to Terno ${name}`,
      lead: "Your payment went through.",
      next: "Pro starts in Terno on its own, with Terno AI on. Open Terno to see it.",
      includes: (name: string) => `With ${name} you can`,
      foot: "Receipts, changing plan and cancelling are in Terno, under Settings → My Account.",
    },
    waiting: {
      // i18n-ignore: the Worker's own en/es table (above)
      title: "Confirming your payment",
      lead: "This usually takes a few seconds.",
      again: "Check again",
      foot: "Or go back to Terno: Pro starts there once the payment is confirmed.",
    },
    unknown: {
      // i18n-ignore: the Worker's own en/es table (above)
      title: "Nothing to confirm here",
      lead: "This page can’t tell how this payment stands. Terno shows your plan under Settings → My Account.",
      foot: (support: string) => `Charged, but no Pro in Terno? Write to ${support}.`,
    },
    // plan 344: the default Pro's six in plain words, as the app's welcome says them (pro.welcome.1…6)
    pro: [
      "See only the email that needs you, most urgent first",
      "Know who’s waiting for your reply",
      "Get the gist of a long conversation in a few lines",
      "Find a reply already written, in your voice",
      "Keep track of what you promised, and what you’re owed",
      "Ask your email anything, and see where the answer came from",
    ],
  },
  es: {
    open: "Abrir Terno",
    done: {
      title: (name: string) => `Te damos la bienvenida a Terno ${name}`,
      lead: "Tu pago se ha completado.",
      next: "Pro empieza solo en Terno, con Terno AI activado. Abre Terno para verlo.",
      includes: (name: string) => `Con ${name} puedes`,
      foot: "Los recibos, el cambio de plan y la cancelación están en Terno, en Ajustes → Mi cuenta.",
    },
    waiting: {
      // i18n-ignore: the Worker's own en/es table (above)
      title: "Confirmando tu pago",
      lead: "Suele tardar unos segundos.",
      again: "Comprobar de nuevo",
      foot: "O vuelve a Terno: Pro empieza allí en cuanto se confirme el pago.",
    },
    unknown: {
      // i18n-ignore: the Worker's own en/es table (above)
      title: "Nada que confirmar aquí",
      lead: "Esta página no puede saber cómo está este pago. Terno muestra tu plan en Ajustes → Mi cuenta.",
      foot: (support: string) => `¿Te han cobrado y no tienes Pro en Terno? Escribe a ${support}.`,
    },
    pro: [
      "Ver solo el correo que te necesita, lo más urgente primero",
      "Saber quién espera tu respuesta",
      "Entender una conversación larga en pocas líneas",
      "Encontrar una respuesta ya escrita, con tu forma de escribir",
      "No perder de vista lo que prometiste y lo que te deben",
      "Preguntarle cualquier cosa a tu correo y ver de dónde sale la respuesta",
    ],
  },
} as const;

/** text into HTML: the catalog's words are the admin's, so every one is escaped (plan 343, Codex critique #5) */
const esc = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/**
 * Plan 343: the page Creem's checkout returns to. It says what happened, what's left (in Terno) and what the plan
 * includes, with one button that brings Terno forward on My Account. Nothing from the request is echoed: the state and
 * the tier come from the claim. `words` is the tier's (null: the default Pro, worded here).
 */
export function returnPage(lang: Language, state: ReturnState, words: TierWords | null = null): string {
  const copy = RETURN_PAGE[lang];
  const open = `<a class="button" href="${OPEN_TERNO}">${copy.open}</a>`;
  if (state === "waiting") {
    const w = copy.waiting;
    // "" reloads this very address: the checkout is asked about again, nothing of it written into the page
    return framedPage(lang, w.title, `<p class="lead">${w.lead}</p><div class="actions"><a class="button quiet" href="">${w.again}</a>${open}</div><p class="foot">${w.foot}</p>`);
  }
  if (state === "unknown") {
    const u = copy.unknown;
    const mail = `<a href="mailto:${SUPPORT}">${SUPPORT}</a>`;
    return framedPage(lang, u.title, `<p class="lead">${u.lead}</p><div class="actions">${open}</div><p class="foot">${u.foot(mail)}</p>`);
  }
  const d = copy.done;
  const name = words ? esc(words.name) : "Pro";
  const lines = words ? words.benefits.map(esc) : copy.pro;
  // Codex review #10: English words on a Spanish page are read as English; #11: Safari keeps a styled list a list
  const listLang = words?.lang && words.lang !== lang ? ` lang="${esc(words.lang)}"` : "";
  const list = lines.length ? `<section><h2>${d.includes(name)}</h2><ul role="list"${listLang}>${lines.map((line) => `<li>${line}</li>`).join("")}</ul></section>` : "";
  return framedPage(lang, d.title(name), `<p class="lead">${d.lead}</p><p class="next">${d.next}</p><div class="actions">${open}</div>${list}<p class="foot">${d.foot}</p>`);
}

/** Terno's icon (brand/terno-icon.svg, plan 345's Clear blue tile), inline: the page loads nothing */
const ICON = `<svg class="icon" viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" rx="24" fill="#3A86FF"/><rect x="18" y="30" width="64" height="44" rx="7" fill="none" stroke="#FFFFFF" stroke-opacity="0.45" stroke-width="4"/><path d="M24 40 L45 56 M76 40 L55 56" fill="none" stroke="#FFFFFF" stroke-opacity="0.45" stroke-width="4" stroke-linecap="round"/><rect x="18" y="28" width="64" height="12" rx="6" fill="#FFFFFF"/><rect x="44" y="28" width="12" height="46" rx="6" fill="#FFFFFF"/></svg>`;

/** Plan 343: the return page's frame, in terno.app's Letter look (its tokens), light and dark by the system. */
function framedPage(lang: Language, title: string, body: string): string {
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${PAGE_TITLE}</title>
<style>
:root { --bg: #ffffff; --ink: #111214; --soft: #3a3c42; --muted: #676a72; --line: #e8e8eb; --key: #f5f5f6; --blue: #2f5bff; --on-blue: #ffffff; --link: #2f5bff; }
@media (prefers-color-scheme: dark) { :root { --bg: #0a0a0b; --ink: #ededef; --soft: #c8c9ce; --muted: #8f929a; --line: #232428; --key: #17181b; --link: #8ea7ff; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--ink); overflow-wrap: anywhere;
  font: 15px/1.55 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
main { width: 100%; max-width: 30rem; padding: 56px 16px; }
.icon { display: block; width: 56px; height: 56px; margin: 0 0 28px; }
h1 { font-size: 28px; line-height: 1.2; font-weight: 650; letter-spacing: -0.02em; margin: 0 0 8px; text-wrap: balance; }
.lead { margin: 0; font-size: 17px; color: var(--soft); }
.next { margin: 16px 0 0; color: var(--muted); }
.actions { display: flex; flex-wrap: wrap; gap: 10px; margin: 28px 0 0; }
.button { display: inline-flex; align-items: center; justify-content: center; min-height: 40px; padding: 0 18px; border-radius: 999px;
  background: var(--blue); color: var(--on-blue); font-weight: 590; text-decoration: none; }
.button:hover { background: color-mix(in srgb, var(--blue) 88%, #000); }
.button.quiet { background: var(--key); color: var(--ink); box-shadow: inset 0 0 0 1px var(--line); }
.button.quiet:hover { background: color-mix(in srgb, var(--key) 92%, var(--ink)); }
.button:focus-visible, a:focus-visible { outline: 2px solid var(--link); outline-offset: 2px; }
section { margin: 36px 0 0; padding: 24px 0 0; border-top: 1px solid var(--line); }
h2 { font-size: 13px; font-weight: 600; color: var(--ink); margin: 0 0 12px; }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
li { color: var(--soft); padding-left: 18px; position: relative; }
li::before { content: ""; position: absolute; left: 2px; top: 0.62em; width: 6px; height: 6px; border-radius: 50%; background: var(--blue); opacity: 0.7; }
.foot { margin: 32px 0 0; font-size: 13px; color: var(--muted); }
/* Codex review #9: a link in a sentence is underlined, not told by its color alone */
a { color: var(--link); text-decoration: underline; text-underline-offset: 2px; }
.button, .button:hover { text-decoration: none; }
</style>
</head>
<body><main>${ICON}<h1>${title}</h1>${body}</main></body>
</html>`;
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

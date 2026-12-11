/**
 * The phone's language: the system's, through the same catalogs and t() as the
 * desktop. Imported by the entry (index.ts), after the polyfills, so every screen reads it set.
 */
import { resolveLocale, setLocale } from "@terno/i18n";
import es from "@terno/i18n/locales/es";
import en from "@terno/i18n/locales/en";

const system = Intl.DateTimeFormat().resolvedOptions().locale;
const locale = resolveLocale("system", [system]);
setLocale(locale, locale === "es" ? es : en);

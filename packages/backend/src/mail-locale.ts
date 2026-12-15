import { DEFAULT_LOCALE, isLocaleId, LOCALES, type LocaleId, type Messages } from "@terno/i18n";
import type { MailStore } from "@terno/store";

/** The renderer's locale, as the windows last told it (a "system" language setting resolves there). */
export const UI_LOCALE_KEY = "ui:locale";

/**
 * The language mail Terno writes for the user goes out in (a forward's header, an invitation's answer): the setting,
 * else the windows' (a "system" setting), else English; with its catalog.
 */
export async function mailLocale(host: { language(): Promise<string>; store: MailStore }): Promise<{ locale: LocaleId; catalog: Messages }> {
  const setting = await host.language();
  let locale: LocaleId = DEFAULT_LOCALE;
  if (isLocaleId(setting)) locale = setting;
  else {
    const ui = await host.store.settings.get<string | null>(UI_LOCALE_KEY, null);
    if (isLocaleId(ui)) locale = ui;
  }
  return { locale, catalog: await LOCALES[locale].load() };
}

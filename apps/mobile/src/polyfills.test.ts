import { afterAll, describe, expect, it, vi } from "vitest";

// Hermes has none of these: take them away before the polyfills and i18n load, as on the phone
const native = vi.hoisted(() => {
  const saved = { Locale: Intl.Locale, PluralRules: Intl.PluralRules, ListFormat: Intl.ListFormat, getCanonicalLocales: Intl.getCanonicalLocales };
  for (const name of Object.keys(saved)) Reflect.deleteProperty(Intl, name);
  return saved;
});

import "./polyfills";
import { formatList, LOCALE_IDS, LOCALES, setLocale, t } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";

afterAll(() => {
  setLocale("en", en);
  Object.assign(Intl, native);
});

describe("the phone's polyfills", () => {
  it("give plurals and lists back to an engine without them", () => {
    expect(Intl.PluralRules).not.toBe(native.PluralRules);
    setLocale("es", es);
    expect(t("list.row.messagesWord", { count: 3 })).toBe("mensajes");
    expect(t("list.row.messagesWord", { count: 1 })).toBe("mensaje");
    expect(formatList(["Ana", "Marta", "Jonas"])).toBe("Ana, Marta y Jonas");
  });

  it("take a region in the phone's language (Mexican Spanish)", () => {
    expect(new Intl.PluralRules("es-MX").select(3)).toBe("other");
    expect(new Intl.ListFormat("es-MX", { type: "conjunction" }).format(["Ana", "Marta"])).toBe("Ana y Marta");
  });

  it("carry data for every language Terno ships", () => {
    for (const id of LOCALE_IDS) {
      const tag = LOCALES[id].tag;
      expect(Intl.PluralRules.supportedLocalesOf([tag]), id).toHaveLength(1);
      expect(Intl.ListFormat.supportedLocalesOf([tag]), id).toHaveLength(1);
    }
  });
});

import type { Messages } from "../types";
import en from "./en";
import enPc from "./en.pc";
import es from "./es";
import esPc from "./es.pc";

/**
 * The languages Terno ships. Adding one: write `xx.ts` (copy `es.ts`; the
 * type check lists what is missing) and add its line here. `name` is the
 * language's own name (never translated); `tag` is the BCP 47 locale for
 * numbers, lists and plural rules; `pc` is its overlay for a PC (plan 365:
 * `xx.pc.ts`, the type check lists what is missing).
 */
export const LOCALES = {
  en: { name: "English", tag: "en-US", load: async (): Promise<Messages> => en, pc: enPc as Messages },
  es: { name: "Español", tag: "es-MX", load: async (): Promise<Messages> => es, pc: esPc as Messages },
} as const;

export type LocaleId = keyof typeof LOCALES;
export const LOCALE_IDS = Object.keys(LOCALES) as [LocaleId, ...LocaleId[]];
export const DEFAULT_LOCALE: LocaleId = "en";

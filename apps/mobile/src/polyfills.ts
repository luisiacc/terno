/**
 * What Hermes, the phone's JavaScript engine, lacks and Terno's shared code uses (plan 370, Stage 1's polyfills start
 * here). Imported first by the root layout, before any module that formats. Each installs only where the engine has
 * none, with the data for every language Terno ships (`LOCALE_IDS`; polyfills.test.ts checks the two lists agree).
 */
// t()'s plurals ("3 messages")
import "@formatjs/intl-pluralrules/polyfill.js";
import "@formatjs/intl-pluralrules/locale-data/en.js";
import "@formatjs/intl-pluralrules/locale-data/es.js";
// formatList ("Ana, Marta and Jonas")
import "@formatjs/intl-listformat/polyfill.js";
import "@formatjs/intl-listformat/locale-data/en.js";
import "@formatjs/intl-listformat/locale-data/es.js";

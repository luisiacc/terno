/**
 * What Hermes, the phone's JavaScript engine, lacks and Terno's shared code uses (plan 370, Stage 1; plan 376 §3, its
 * list measured on the simulator at `terno://dev/runtime`). Imported first by the entry (index.ts), before any module
 * that formats or hashes. Each installs only where the engine has none, with the data for every language Terno ships
 * (`LOCALE_IDS`; polyfills.test.ts checks the two lists agree). Hermes already has TextEncoder and a TextDecoder that
 * knows UTF-8 (with `fatal`), windows-1252, latin1 and the ISO-8859 family; Expo adds DOMException, structuredClone,
 * fetch with streaming bodies, Blob and TransformStream; React Native has AbortSignal.any and AbortSignal.timeout.
 */
import { digest, getRandomValues, randomUUID, type CryptoDigestAlgorithm } from "expo-crypto";
import { installCrypto } from "./host/crypto";
import { installDecompression } from "./host/decompression";
import { installText } from "./host/text";
import { TernoText } from "terno-text";
// first: the plural and list polyfills resolve every tag through Intl.Locale ("es-MX" threw without it)
import "@formatjs/intl-getcanonicallocales/polyfill.js";
import "@formatjs/intl-locale/polyfill.js";
// t()'s plurals ("3 messages")
import "@formatjs/intl-pluralrules/polyfill.js";
import "@formatjs/intl-pluralrules/locale-data/en.js";
import "@formatjs/intl-pluralrules/locale-data/es.js";
// formatList ("Ana, Marta and Jonas")
import "@formatjs/intl-listformat/polyfill.js";
import "@formatjs/intl-listformat/locale-data/en.js";
import "@formatjs/intl-listformat/locale-data/es.js";
// AI's cut at a word (cutAtWord in @terno/ai's dated.ts): words and graphemes, no locale data needed
import "@formatjs/intl-segmenter/polyfill.js";

// every encoding mail comes in (Shift_JIS, EUC-KR, GB18030, Big5 …) and words split by the system's dictionaries (plan 384 §2)
installText(globalThis as unknown as Parameters<typeof installText>[0], TernoText);

// crypto: the device's CSPRNG for random values and ids, its digests, the @noble libraries for the rest of crypto.subtle's subset
installCrypto(globalThis as { crypto?: Partial<Crypto> }, {
  getRandomValues: (array) => getRandomValues(array as unknown as Uint8Array) as unknown as typeof array,
  randomUUID,
  // CommonCrypto on iOS, MessageDigest on Android: @noble's SHA-256 runs at ~2.5 MB/s on Hermes (terno://dev/runtime)
  digest: (hash, data) => digest(hash as CryptoDigestAlgorithm, data),
});
// the Gmail check's look inside a .tgz (gmail-blocked.ts)
installDecompression(globalThis as Parameters<typeof installDecompression>[0]);

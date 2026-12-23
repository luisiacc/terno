import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/**
 * Plan 385 §5: iOS asks for the photo library and the camera in the system's words, with Terno's reason under them: the
 * reason is the catalog's (en, es), written to each language's InfoPlist.strings by app.json's `locales`, the English
 * also the plugin's base. A changed string here without the catalog (or the other way) fails. Plan 462 §3: the
 * microphone and speech recognition, for dictation, the same way (the microphone's base through both plugins that set
 * it, speech's in `infoPlist`, which no plugin sets).
 */
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

it("the permission reasons iOS shows, and an unopened alert's words, are the catalog's, in every language the app ships", () => {
  const app = read("../app.json").expo;
  const catalogs = { en, es } as const;
  expect(Object.keys(app.locales).sort()).toEqual(app.ios.infoPlist.CFBundleLocalizations.slice().sort());
  for (const [lang, catalog] of Object.entries(catalogs)) {
    const strings = read(`.${app.locales[lang]}`).ios;
    expect(strings).toEqual({
      NSPhotoLibraryUsageDescription: catalog["mobile.permission.photos"],
      NSCameraUsageDescription: catalog["mobile.permission.camera"],
      NSMicrophoneUsageDescription: catalog["mobile.permission.microphone"],
      NSSpeechRecognitionUsageDescription: catalog["mobile.permission.speech"],
      // plan 540 stage 3: what an alert says until it's opened, by the name the server sends
      "Localizable.strings": { "notice.generic": catalog["mobile.notify.generic"] },
    });
  }
  const plugin = (name: string) => app.plugins.find((p: unknown) => Array.isArray(p) && p[0] === name)[1];
  const picker = plugin("expo-image-picker");
  expect([picker.photosPermission, picker.cameraPermission, picker.microphonePermission]).toEqual([en["mobile.permission.photos"], en["mobile.permission.camera"], en["mobile.permission.microphone"]]);
  expect(plugin("expo-audio").microphonePermission).toBe(en["mobile.permission.microphone"]);
  expect(app.ios.infoPlist.NSSpeechRecognitionUsageDescription).toBe(en["mobile.permission.speech"]);
});

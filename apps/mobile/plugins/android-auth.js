// Plan 384 §5: Outlook's sign-in redirect on Android, msauth://<package>/<signature hash>, handed to the app by an intent
// filter on the main activity. Added only when app.json's extra.oauth.androidSignatureHash is set (the owner's upload
// key's, registered in Entra), so prebuild makes it again each time.
const { withAndroidManifest } = require("expo/config-plugins");

/** the manifest with the redirect's intent filter on .MainActivity (once) */
function addAuthFilter(manifest, pkg, hash) {
  const main = manifest.manifest.application?.[0]?.activity?.find((a) => a.$["android:name"] === ".MainActivity");
  if (!main) throw new Error("android-auth: no MainActivity in the manifest");
  const filters = (main["intent-filter"] ??= []);
  if (!filters.some((f) => f.data?.some((d) => d.$["android:scheme"] === "msauth"))) {
    filters.push({
      action: [{ $: { "android:name": "android.intent.action.VIEW" } }],
      category: [{ $: { "android:name": "android.intent.category.DEFAULT" } }, { $: { "android:name": "android.intent.category.BROWSABLE" } }],
      // the path as Android compares it: the hash itself, not its URL encoding
      data: [{ $: { "android:scheme": "msauth", "android:host": pkg, "android:path": `/${hash}` } }],
    });
  }
  return manifest;
}

module.exports = function withAndroidAuth(config) {
  const hash = config.extra?.oauth?.androidSignatureHash;
  const pkg = config.android?.package;
  if (!hash || !pkg) return config;
  return withAndroidManifest(config, (c) => {
    c.modResults = addAuthFilter(c.modResults, pkg, hash);
    return c;
  });
};
module.exports.addAuthFilter = addAuthFilter;

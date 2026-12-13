// Plan 441: the fonts built into the app, through expo-font's own config plugin (the iOS target's resources and
// UIAppFonts, Android's assets/fonts): nothing loads at run time. expo-font comes with expo, which autolinks it; it's
// required from expo's own install rather than made a dependency of ours, which pnpm would link as a second copy.
const { dirname } = require("node:path");

/** each font's file; its name (less .ttf) is its PostScript name, the family the style asks for on both platforms */
const FONTS = ["./assets/fonts/NewsreaderTitle.ttf"];

function withTernoFonts(config) {
  const expo = dirname(require.resolve("expo/package.json"));
  const plugin = require(require.resolve("expo-font/app.plugin", { paths: [expo] }));
  const withFonts = plugin.default ?? plugin;
  return withFonts(config, { fonts: FONTS });
}

module.exports = withTernoFonts;
module.exports.FONTS = FONTS;

// Expo's preset (from expo itself, as Expo's own default config takes it), with TypeScript's `declare` fields allowed
// first: the shared packages type an error's evidence as a declared field (no own property until set), which React
// Native's Flow transform refuses in a .ts file.
const { dirname } = require("node:path");

const preset = require.resolve("babel-preset-expo", { paths: [dirname(require.resolve("expo/package.json"))] });
const typescript = require.resolve("@babel/plugin-transform-typescript", { paths: [dirname(preset)] });
const declareFields = (isTSX) => [typescript, { isTSX, allowNamespaces: true, allowDeclareFields: true }];

module.exports = (api) => {
  api.cache(true);
  return {
    presets: [preset],
    overrides: [
      { test: (file) => !!file && file.endsWith(".ts"), plugins: [declareFields(false)] },
      { test: (file) => !!file && file.endsWith(".tsx"), plugins: [declareFields(true)] },
    ],
  };
};

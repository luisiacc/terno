// Plan 384: a pure C++ module on Android (no Java of its own): autolinking builds cpp/CMakeLists.txt and registers TernoText.
module.exports = {
  dependency: {
    platforms: {
      android: {
        sourceDir: "cpp",
        cxxModuleCMakeListsPath: "CMakeLists.txt",
        cxxModuleCMakeListsModuleName: "terno-text",
        cxxModuleHeaderName: "TernoText",
      },
      ios: {},
    },
  },
};

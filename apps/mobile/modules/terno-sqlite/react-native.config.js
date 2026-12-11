// Plan 376: a pure C++ module on Android (no Java): autolinking builds cpp/CMakeLists.txt and registers TernoSqlite.
module.exports = {
  dependency: {
    platforms: {
      android: {
        sourceDir: "cpp",
        cxxModuleCMakeListsPath: "CMakeLists.txt",
        cxxModuleCMakeListsModuleName: "terno-sqlite",
        cxxModuleHeaderName: "TernoSqlite",
      },
      ios: {},
    },
  },
};

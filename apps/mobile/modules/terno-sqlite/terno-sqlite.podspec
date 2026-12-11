require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

# Plan 376: the C++ module and the vendored SQLite amalgamation (3.53.4, node:sqlite's), compiled as node:sqlite compiles it.
Pod::Spec.new do |s|
  s.name         = "terno-sqlite"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.license      = "UNLICENSED"
  s.authors      = "Luisiacc LLC"
  s.homepage     = "https://terno.app"
  s.platforms    = { :ios => "16.4" }
  s.source       = { :path => "." }
  s.source_files = "ios/**/*.{h,mm}", "cpp/**/*.{h,cpp,c}"
  s.private_header_files = "cpp/sqlite/*.h"
  s.pod_target_xcconfig = {
    "GCC_PREPROCESSOR_DEFINITIONS" => [
      "SQLITE_ENABLE_FTS5=1",
      "SQLITE_ENABLE_DBSTAT_VTAB=1",
      "SQLITE_ENABLE_MATH_FUNCTIONS=1",
      "SQLITE_DQS=0",
      "SQLITE_DEFAULT_MEMSTATUS=0",
      "SQLITE_OMIT_DEPRECATED=1",
      "SQLITE_OMIT_LOAD_EXTENSION=1",
      "SQLITE_THREADSAFE=2",
      "SQLITE_DEFAULT_WAL_SYNCHRONOUS=1",
      "SQLITE_USE_ALLOCA=1",
      "HAVE_USLEEP=1",
    ].join(" "),
    "CLANG_CXX_LANGUAGE_STANDARD" => "c++20",
    "OTHER_CFLAGS" => "-Wno-everything",
  }
  install_modules_dependencies(s)
end

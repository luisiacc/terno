require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

# Plan 384: the C++ module; on iOS it decodes and splits words with CoreFoundation (no library of its own).
Pod::Spec.new do |s|
  s.name         = "terno-text"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.license      = "UNLICENSED"
  s.authors      = "Luisiacc LLC"
  s.homepage     = "https://terno.app"
  s.platforms    = { :ios => "16.4" }
  s.source       = { :path => "." }
  s.source_files = "ios/**/*.{h,mm}", "cpp/**/*.{h,cpp}"
  s.exclude_files = "cpp/TextAndroid.cpp"
  s.frameworks   = "CoreFoundation"
  s.pod_target_xcconfig = { "CLANG_CXX_LANGUAGE_STANDARD" => "c++20" }
  install_modules_dependencies(s)
end

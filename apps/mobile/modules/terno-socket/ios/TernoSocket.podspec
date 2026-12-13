require "json"

package = JSON.parse(File.read(File.join(__dir__, "..", "package.json")))

# Plan 387: the mail socket (URLSessionStreamTask: TLS from the start, or after STARTTLS), as a local Expo module; plan
# 445: icon connections to a checked address (Network.framework).
Pod::Spec.new do |s|
  s.name           = "TernoSocket"
  s.version        = package["version"]
  s.summary        = package["description"]
  s.license        = "UNLICENSED"
  s.authors        = "Luisiacc LLC"
  s.homepage       = "https://terno.app"
  s.platforms      = { :ios => "16.4" }
  s.source         = { :path => "." }
  s.static_framework = true
  s.dependency "ExpoModulesCore"
  s.source_files   = "**/*.swift"
  s.frameworks     = "Security", "Network"
  s.pod_target_xcconfig = { "DEFINES_MODULE" => "YES", "SWIFT_COMPILATION_MODE" => "wholemodule" }
end

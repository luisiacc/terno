require "json"

package = JSON.parse(File.read(File.join(__dir__, "..", "package.json")))

# Plan 381: the app refresh task and local notifications, as a local Expo module.
Pod::Spec.new do |s|
  s.name           = "TernoLifecycle"
  s.version        = package["version"]
  s.summary        = package["description"]
  s.license        = "UNLICENSED"
  s.authors        = "Luisiacc LLC"
  s.homepage       = "https://terno.app"
  s.platforms      = { :ios => "16.4" }
  s.source         = { :path => "." }
  s.static_framework = true
  s.dependency "ExpoModulesCore"
  # the headless start (HeadlessStart.swift): the app delegate's React Native factory
  s.dependency "Expo"
  s.dependency "React-RCTAppDelegate"
  s.source_files   = "**/*.{h,mm,swift}"
  s.frameworks     = "BackgroundTasks", "UserNotifications"
  s.pod_target_xcconfig = { "DEFINES_MODULE" => "YES", "SWIFT_COMPILATION_MODE" => "wholemodule" }
end

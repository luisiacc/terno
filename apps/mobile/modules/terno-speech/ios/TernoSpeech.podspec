require "json"

package = JSON.parse(File.read(File.join(__dir__, "..", "package.json")))

# Plan 462 §3: dictation on the device (SFSpeechRecognizer with requiresOnDeviceRecognition, AVAudioEngine), as a local
# Expo module.
Pod::Spec.new do |s|
  s.name           = "TernoSpeech"
  s.version        = package["version"]
  s.summary        = package["description"]
  s.license        = "UNLICENSED"
  s.authors        = "Luisiacc LLC"
  s.homepage       = "https://terno.app"
  s.platforms      = { :ios => "16.4" }
  s.source         = { :path => "." }
  s.static_framework = true
  s.dependency "ExpoModulesCore"
  s.source_files   = "**/*.{h,m,swift}"
  s.frameworks     = "Speech", "AVFoundation", "Accelerate"
  s.pod_target_xcconfig = { "DEFINES_MODULE" => "YES", "SWIFT_COMPILATION_MODE" => "wholemodule" }
end

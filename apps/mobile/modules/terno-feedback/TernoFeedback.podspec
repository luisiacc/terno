# Plan 437 §11: the phone's UI sounds (AVAudioPlayer, the ambient session) and haptics (held feedback generators), as iOS makes its own.
# At the module's root, so the sounds (sounds/, which Android's expo-audio path imports too) are inside the pod.
Pod::Spec.new do |s|
  s.name           = 'TernoFeedback'
  s.version        = '0.1.0'
  s.summary        = 'UI sounds and haptics for Terno'
  s.description    = 'Opening and going-back sounds through AVAudioPlayers readied ahead, and haptics through generators made once and readied ahead.'
  s.author         = 'Luisiacc LLC'
  s.homepage       = 'https://terno.app'
  s.license        = { :type => 'Proprietary' }
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.swift_version  = '5.9'
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'AVFoundation', 'UIKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files   = 'ios/**/*.swift'
  s.resource_bundles = { 'TernoFeedbackSounds' => ['sounds/*.wav'] }
end

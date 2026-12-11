# Plan 372: Terno Pro through Apple's in-app purchase, a thin StoreKit 2 module (no third-party library)
Pod::Spec.new do |s|
  s.name           = 'TernoIap'
  s.version        = '0.1.0'
  s.summary        = 'StoreKit 2 for Terno Pro'
  s.description    = 'Products, purchases bound to an appAccountToken, unfinished and updated transactions, finish, Restore and Manage Subscriptions.'
  s.author         = 'Luisiacc LLC'
  s.homepage       = 'https://terno.app'
  s.license        = { :type => 'Proprietary' }
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.swift_version  = '5.9'
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'StoreKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files   = '**/*.swift'
end

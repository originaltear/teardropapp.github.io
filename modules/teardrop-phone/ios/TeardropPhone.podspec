Pod::Spec.new do |s|
  s.name           = 'TeardropPhone'
  s.version        = '1.0.0'
  s.summary        = 'App icon shortcuts and a cover for the app switcher'
  s.author         = 'Teardrop'
  s.homepage       = 'https://teardropapp.com'
  s.license        = 'Proprietary'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end

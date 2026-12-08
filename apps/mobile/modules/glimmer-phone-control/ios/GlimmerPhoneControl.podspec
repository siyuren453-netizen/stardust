Pod::Spec.new do |s|
  s.name           = 'GlimmerPhoneControl'
  s.version        = '1.0.0'
  s.summary        = 'Clean-room iOS phone control module with AppIntents, Shortcuts, and WebDriverAgent bridge.'
  s.description    = 'Provides local phone control via Apple AppIntents, Shortcuts URL schemes, and optional W3C WebDriverAgent HTTP bridge without paid entitlements.'
  s.author         = 'T3 Tools'
  s.homepage       = 'https://t3tools.com'
  s.platforms      = {
    :ios => '18.0',
  }
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }
  s.source_files = '**/*.swift'
  s.frameworks = 'UIKit', 'AppIntents'
end

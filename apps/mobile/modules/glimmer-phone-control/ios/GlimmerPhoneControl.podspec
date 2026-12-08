Pod::Spec.new do |s|
  s.name           = 'GlimmerPhoneControl'
  s.version        = '1.0.0'
  s.summary        = 'Clean-room iOS phone control module with native system tools, CoreDevice (IDevice), AppIntents, Shortcuts, and WebDriverAgent bridge.'
  s.description    = 'Provides local iOS phone control via Apple EventKit/Contacts/MessageUI/Vision, optional MIT IDevice CoreDevice tunnel, AppIntents, Shortcuts URL schemes, and W3C WebDriverAgent HTTP bridge without paid entitlements.'
  s.author         = 'T3 Tools'
  s.homepage       = 'https://t3tools.com'
  s.platforms      = {
    :ios => '18.0',
  }
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.frameworks = 'UIKit', 'AppIntents', 'EventKit', 'Contacts', 'MessageUI', 'Vision', 'Security', 'SystemConfiguration', 'CFNetwork'
  s.libraries = 'c++', 'resolv', 'z'

  pod_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }
  if File.exist?(File.join(__dir__, 'Frameworks', 'IDevice.xcframework'))
    s.vendored_frameworks = 'Frameworks/IDevice.xcframework'
    pod_xcconfig['SWIFT_INCLUDE_PATHS'] = '$(inherited) "$(PODS_XCFRAMEWORKS_BUILD_DIR)/GlimmerPhoneControl" "$(PODS_XCFRAMEWORKS_BUILD_DIR)/GlimmerPhoneControl/Headers" "$(PODS_XCFRAMEWORKS_BUILD_DIR)/GlimmerPhoneControl/IDevice/Headers"'
  end
  s.pod_target_xcconfig = pod_xcconfig
end

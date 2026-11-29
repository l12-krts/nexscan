require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'NexscanNative'
  s.version        = package['version']
  s.summary        = package['description']
  s.description    = package['description']
  s.license        = package['license']
  s.author         = package['author']
  s.homepage       = package['homepage']
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: 'https://github.com/l12-krts/nexscan.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = 'ios/**/*.{h,m,mm,swift}', 'cpp/*.{h,cpp}'
  # Only the Objective-C bridge header is visible to Swift; the C++ core stays private.
  s.public_header_files = 'ios/NXCVBridge.h'
  s.private_header_files = 'cpp/*.h'
  s.frameworks = 'AVFoundation', 'Vision', 'CoreImage', 'ImageIO'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++17',
    'GCC_OPTIMIZATION_LEVEL' => '3',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end

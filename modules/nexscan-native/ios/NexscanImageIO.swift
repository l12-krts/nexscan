import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Tightly packed RGBA8 pixels, upright (EXIF orientation applied).
struct RGBAImage {
  var data: Data
  let width: Int
  let height: Int
  var stride: Int { width * 4 }
}

enum NexscanImageIOError: Error, CustomStringConvertible {
  case cannotOpen(String)
  case cannotDecode(String)
  case cannotWrite(String)

  var description: String {
    switch self {
    case .cannotOpen(let s): return "Cannot open image: \(s)"
    case .cannotDecode(let s): return "Cannot decode image: \(s)"
    case .cannotWrite(let s): return "Cannot write image: \(s)"
    }
  }
}

enum NexscanImageIO {
  static func fileURL(_ uri: String) -> URL {
    if let u = URL(string: uri), u.scheme != nil { return u }
    return URL(fileURLWithPath: uri)
  }

  /// Pixel size after orientation is applied.
  static func uprightSize(_ uri: String) -> (Int, Int)? {
    guard let src = CGImageSourceCreateWithURL(fileURL(uri) as CFURL, nil),
      let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
      let w = props[kCGImagePropertyPixelWidth] as? Int,
      let h = props[kCGImagePropertyPixelHeight] as? Int
    else { return nil }
    let o = (props[kCGImagePropertyOrientation] as? UInt32) ?? 1
    return o >= 5 ? (h, w) : (w, h)
  }

  /// Focal length in pixels from EXIF (35mm-equivalent), for the upright image size.
  static func focalPx(_ uri: String) -> Float {
    guard let src = CGImageSourceCreateWithURL(fileURL(uri) as CFURL, nil),
      let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
      let exif = props[kCGImagePropertyExifDictionary] as? [CFString: Any],
      let f35 = exif[kCGImagePropertyExifFocalLenIn35mmFilm] as? Double, f35 > 0,
      let (w, h) = uprightSize(uri)
    else { return 0 }
    // 35mm-equivalent focal lengths are defined against the 43.27mm diagonal.
    let diag = (Double(w * w + h * h)).squareRoot()
    return Float(f35 * diag / 43.27)
  }

  /// Decode with orientation applied, optionally downscaled so the long side <= maxSide.
  static func load(_ uri: String, maxSide: Int = 0) throws -> RGBAImage {
    let url = fileURL(uri)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else {
      throw NexscanImageIOError.cannotOpen(uri)
    }
    let full = uprightSize(uri).map { max($0.0, $0.1) } ?? 8192
    let target = maxSide > 0 ? min(maxSide, full) : full
    let opts: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: target,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else {
      throw NexscanImageIOError.cannotDecode(uri)
    }
    return try rgba(from: cg)
  }

  static func rgba(from cg: CGImage) throws -> RGBAImage {
    let w = cg.width, h = cg.height
    var data = Data(count: w * h * 4)
    let space = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    let ok = data.withUnsafeMutableBytes { (buf: UnsafeMutableRawBufferPointer) -> Bool in
      guard let ctx = CGContext(
        data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
        space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue)
      else { return false }
      ctx.setFillColor(CGColor(gray: 1, alpha: 1))
      ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
      ctx.interpolationQuality = .high
      ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
      return true
    }
    if !ok { throw NexscanImageIOError.cannotDecode("context") }
    return RGBAImage(data: data, width: w, height: h)
  }

  static func cgImage(_ img: RGBAImage) -> CGImage? {
    guard let provider = CGDataProvider(data: img.data as CFData) else { return nil }
    let space = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    return CGImage(
      width: img.width, height: img.height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: img.stride,
      space: space,
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue),
      provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
  }

  static func writeJPEG(_ img: RGBAImage, to url: URL, quality: Double = 0.9) throws {
    guard let cg = cgImage(img),
      let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
    else { throw NexscanImageIOError.cannotWrite(url.path) }
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    CGImageDestinationAddImage(dest, cg, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    if !CGImageDestinationFinalize(dest) { throw NexscanImageIOError.cannotWrite(url.path) }
  }

  static func outputURL(_ requested: String?, prefix: String) -> URL {
    if let r = requested, !r.isEmpty { return fileURL(r) }
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("nexscan", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir.appendingPathComponent("\(prefix)-\(UUID().uuidString).jpg")
  }
}

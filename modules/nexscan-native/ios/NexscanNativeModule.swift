import AVFoundation
import ExpoModulesCore
import Vision

/// JS-facing boundaries use coordinates normalised to 0...1 of the upright image,
/// so the same boundary works on a thumbnail, the editor preview and the full photo.
enum BoundaryCoding {
  static func scale(_ dict: [String: Any], sx: Double, sy: Double) -> [String: Any] {
    var out = dict
    for key in ["corners", "top", "right", "bottom", "left"] {
      guard let pts = dict[key] as? [[Any]] else { continue }
      out[key] = pts.map { p -> [Double] in
        let x = (p.first as? NSNumber)?.doubleValue ?? 0
        let y = (p.count > 1 ? (p[1] as? NSNumber)?.doubleValue : 0) ?? 0
        return [x * sx, y * sy]
      }
    }
    return out
  }

  static func normalized(_ dict: [String: Any], width: Int, height: Int) -> [String: Any] {
    scale(dict, sx: 1 / Double(max(1, width)), sy: 1 / Double(max(1, height)))
  }

  static func pixels(_ dict: [String: Any], width: Int, height: Int) -> [String: Any] {
    scale(dict, sx: Double(width), sy: Double(height))
  }
}

struct NexscanError: Error, CustomStringConvertible {
  let description: String
}

public class NexscanNativeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NexscanNative")

    AsyncFunction("getCameraPermissionAsync") { () -> String in
      Self.permissionString(AVCaptureDevice.authorizationStatus(for: .video))
    }

    AsyncFunction("requestCameraPermissionAsync") { (promise: Promise) in
      AVCaptureDevice.requestAccess(for: .video) { _ in
        promise.resolve(Self.permissionString(AVCaptureDevice.authorizationStatus(for: .video)))
      }
    }

    // Full detection on a photo. Also reports size and focal length so callers
    // can flatten with the right camera model.
    AsyncFunction("detectDocumentAsync") { (uri: String) -> [String: Any] in
      // 24–48 MP photos are capped like on Android: detection doesn't need more.
      let img = try NexscanImageIO.load(uri, maxSide: 4096)
      let full = NexscanImageIO.uprightSize(uri) ?? (img.width, img.height)
      let result = img.data.withUnsafeBytes { buf -> NSDictionary in
        NXCVBridge.detect(
          buf.bindMemory(to: UInt8.self).baseAddress!, width: Int32(img.width), height: Int32(img.height),
          stride: Int32(img.stride), format: .RGBA, live: false, prior: nil) as NSDictionary
      }
      return [
        "width": full.0,
        "height": full.1,
        "focalPx": NexscanImageIO.focalPx(uri),
        "boundary": BoundaryCoding.normalized(result as? [String: Any] ?? [:], width: img.width, height: img.height),
      ]
    }

    // Re-fit curved edges around corners the user placed (normalised).
    AsyncFunction("refineBoundaryAsync") { (uri: String, corners: [[Double]]) -> [String: Any] in
      guard corners.count == 4 else { throw NexscanError(description: "Expected 4 corners") }
      let img = try NexscanImageIO.load(uri, maxSide: 2400)
      let px = corners.map { [NSNumber(value: $0[0] * Double(img.width)), NSNumber(value: $0[1] * Double(img.height))] }
      let result = img.data.withUnsafeBytes { buf -> NSDictionary in
        NXCVBridge.refine(
          buf.bindMemory(to: UInt8.self).baseAddress!, width: Int32(img.width), height: Int32(img.height),
          stride: Int32(img.stride), corners: px) as NSDictionary
      }
      return BoundaryCoding.normalized(result as? [String: Any] ?? [:], width: img.width, height: img.height)
    }

    // Flatten (perspective + curl) into a JPEG.
    AsyncFunction("flattenPageAsync") { (uri: String, boundary: [String: Any], options: [String: Any]) -> [String: Any] in
      let img = try NexscanImageIO.load(uri, maxSide: 4096)
      let maxSide = (options["maxSide"] as? NSNumber)?.intValue ?? 3508
      var focal = (options["focalPx"] as? NSNumber)?.floatValue ?? 0
      // focalPx is given for the full upright photo; it scales with the decoded size.
      if let full = NexscanImageIO.uprightSize(uri), focal > 0 {
        focal *= Float(max(img.width, img.height)) / Float(max(full.0, full.1))
      }
      let flattenCurl = (options["flattenCurl"] as? Bool) ?? true
      let px = BoundaryCoding.pixels(boundary, width: img.width, height: img.height)
      var ow: Int32 = 0, oh: Int32 = 0
      let out = img.data.withUnsafeBytes { buf -> Data? in
        NXCVBridge.flatten(
          buf.bindMemory(to: UInt8.self).baseAddress!, width: Int32(img.width), height: Int32(img.height),
          stride: Int32(img.stride), boundary: px, focalPx: focal, maxSide: Int32(maxSide),
          flattenCurl: flattenCurl, outWidth: &ow, outHeight: &oh)
      }
      guard let data = out else { throw NexscanError(description: "Could not flatten page") }
      let url = NexscanImageIO.outputURL(options["outputUri"] as? String, prefix: "flat")
      try NexscanImageIO.writeJPEG(RGBAImage(data: data, width: Int(ow), height: Int(oh)), to: url, quality: 0.92)
      return ["uri": url.absoluteString, "width": Int(ow), "height": Int(oh)]
    }

    // Colour mode + manual adjustments on an already flattened page.
    AsyncFunction("applyColorAsync") { (uri: String, options: [String: Any]) -> [String: Any] in
      let maxSide = (options["maxSide"] as? NSNumber)?.intValue ?? 0
      var img = try NexscanImageIO.load(uri, maxSide: maxSide)
      let mode = (options["mode"] as? NSNumber)?.intValue ?? 1
      let b = (options["brightness"] as? NSNumber)?.floatValue ?? 0
      let c = (options["contrast"] as? NSNumber)?.floatValue ?? 0
      let t = (options["temperature"] as? NSNumber)?.floatValue ?? 0
      let w = img.width, h = img.height
      img.data.withUnsafeMutableBytes { buf in
        NXCVBridge.enhance(
          buf.bindMemory(to: UInt8.self).baseAddress!, width: Int32(w), height: Int32(h), mode: Int32(mode),
          brightness: b, contrast: c, temperature: t)
      }
      let quality = (options["quality"] as? NSNumber)?.doubleValue ?? 0.9
      let url = NexscanImageIO.outputURL(options["outputUri"] as? String, prefix: "page")
      try NexscanImageIO.writeJPEG(img, to: url, quality: quality)
      return ["uri": url.absoluteString, "width": w, "height": h]
    }

    AsyncFunction("supportedOcrLanguagesAsync") { () -> [String] in
      Self.visionLanguages()
    }

    // Apple Vision text recognition. Lines come back in reading order with
    // normalised boxes (top-left origin).
    AsyncFunction("recognizeTextAsync") { (uri: String, languages: [String], promise: Promise) in
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          let img = try NexscanImageIO.load(uri, maxSide: 3000)
          guard let cg = NexscanImageIO.cgImage(img) else { throw NexscanError(description: "decode") }
          let request = VNRecognizeTextRequest()
          request.recognitionLevel = .accurate
          request.usesLanguageCorrection = true
          let supported = (try? request.supportedRecognitionLanguages()) ?? []
          let wanted = languages.compactMap { code in supported.first { $0.lowercased().hasPrefix(code.lowercased()) } }
          if !wanted.isEmpty { request.recognitionLanguages = wanted }
          if #available(iOS 16.0, *) { request.automaticallyDetectsLanguage = wanted.count != 1 }
          let handler = VNImageRequestHandler(cgImage: cg, options: [:])
          try handler.perform([request])
          var lines: [[String: Any]] = []
          for obs in request.results ?? [] {
            guard let cand = obs.topCandidates(1).first else { continue }
            let bb = obs.boundingBox
            lines.append([
              "text": cand.string,
              "confidence": cand.confidence,
              "x": bb.minX, "y": 1 - bb.maxY, "width": bb.width, "height": bb.height,
            ])
          }
          promise.resolve([
            "lines": lines,
            "engine": "vision",
            "languages": wanted,
            "width": img.width,
            "height": img.height,
          ])
        } catch {
          promise.reject("ERR_OCR", "\(error)")
        }
      }
    }

    View(NexscanCameraView.self) {
      Events("onDocument", "onCameraReady", "onCameraError")

      Prop("torch") { (view: NexscanCameraView, on: Bool) in
        view.setTorch(on)
      }

      Prop("active") { (view: NexscanCameraView, on: Bool) in
        view.setActive(on)
      }

      AsyncFunction("takePictureAsync") { (view: NexscanCameraView, promise: Promise) in
        view.takePicture(promise)
      }

    }
  }

  static func permissionString(_ s: AVAuthorizationStatus) -> String {
    switch s {
    case .authorized: return "granted"
    case .denied, .restricted: return "denied"
    default: return "undetermined"
    }
  }

  static func visionLanguages() -> [String] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    let langs = (try? request.supportedRecognitionLanguages()) ?? []
    return Array(Set(langs.map { String($0.split(separator: "-").first ?? Substring($0)).lowercased() })).sorted()
  }
}

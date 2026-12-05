import AVFoundation
import ExpoModulesCore
import UIKit

/// Back-camera preview with live document detection.
///
/// - Preview: AVCaptureVideoPreviewLayer, aspect-fill.
/// - Analysis: BGRA video frames rotated upright, detected on a serial queue;
///   late frames are dropped so the outline never lags behind a backlog.
/// - Capture: AVCapturePhotoOutput at full quality, written to a temp JPEG.
///
/// `onDocument` reports corners normalised to the (upright) frame, plus the
/// frame size, so JS can map them onto the aspect-filled preview.
class NexscanCameraView: ExpoView, AVCaptureVideoDataOutputSampleBufferDelegate, AVCapturePhotoCaptureDelegate {
  let onDocument = EventDispatcher()
  let onCameraReady = EventDispatcher()
  let onCameraError = EventDispatcher()

  private let session = AVCaptureSession()
  private let previewLayer: AVCaptureVideoPreviewLayer
  private let videoOutput = AVCaptureVideoDataOutput()
  private let photoOutput = AVCapturePhotoOutput()
  private let sessionQueue = DispatchQueue(label: "nexscan.camera.session")
  private let analysisQueue = DispatchQueue(label: "nexscan.camera.analysis", qos: .userInitiated)
  private var device: AVCaptureDevice?
  private var configured = false
  private var wantsActive = true
  private var wantsTorch = false
  private var pending: [Int64: Promise] = [:]
  private var lastRun: CFTimeInterval = 0
  /// Page found in the previous analysed frame (frame pixels), fed back as a tracking prior.
  private var trackedCorners: [[NSNumber]]? = nil
  /// The outline updates five times a second: smooth to the eye, light on the battery.
  private let analysisInterval: CFTimeInterval = 0.2

  required init(appContext: AppContext? = nil) {
    previewLayer = AVCaptureVideoPreviewLayer(session: session)
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .black
    previewLayer.videoGravity = .resizeAspectFill
    layer.addSublayer(previewLayer)
    startIfPossible()
  }

  // Stop the camera when the view leaves the screen; resume when it returns.
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { shutdown() } else { startIfPossible() }
  }

  deinit {
    let session = self.session
    sessionQueue.async { if session.isRunning { session.stopRunning() } }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    previewLayer.frame = bounds
    CATransaction.commit()
  }

  // MARK: - Props

  func setActive(_ on: Bool) {
    wantsActive = on
    startIfPossible()
  }

  func setTorch(_ on: Bool) {
    wantsTorch = on
    sessionQueue.async { [weak self] in self?.applyTorch() }
  }

  func shutdown() {
    sessionQueue.async { [weak self] in
      guard let self else { return }
      if self.session.isRunning { self.session.stopRunning() }
    }
  }

  // MARK: - Session

  private func startIfPossible() {
    let status = AVCaptureDevice.authorizationStatus(for: .video)
    guard status == .authorized else {
      if status == .denied || status == .restricted {
        onCameraError(["message": "Camera access is off for Nexscan."])
      }
      return
    }
    sessionQueue.async { [weak self] in
      guard let self else { return }
      if !self.configured { self.configure() }
      guard self.configured else { return }
      if self.wantsActive && !self.session.isRunning {
        self.session.startRunning()
        self.applyTorch()
        DispatchQueue.main.async { self.onCameraReady([:]) }
      } else if !self.wantsActive && self.session.isRunning {
        self.session.stopRunning()
      }
    }
  }

  private func configure() {
    guard
      let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
      let input = try? AVCaptureDeviceInput(device: device)
    else {
      DispatchQueue.main.async { self.onCameraError(["message": "No camera available."]) }
      return
    }
    self.device = device
    session.beginConfiguration()
    session.sessionPreset = .photo
    if session.canAddInput(input) { session.addInput(input) }

    videoOutput.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    videoOutput.alwaysDiscardsLateVideoFrames = true
    videoOutput.setSampleBufferDelegate(self, queue: analysisQueue)
    if session.canAddOutput(videoOutput) { session.addOutput(videoOutput) }

    if session.canAddOutput(photoOutput) { session.addOutput(photoOutput) }
    photoOutput.maxPhotoQualityPrioritization = .quality

    for connection in [videoOutput.connection(with: .video), photoOutput.connection(with: .video), previewLayer.connection] {
      guard let c = connection else { continue }
      if #available(iOS 17.0, *) {
        if c.isVideoRotationAngleSupported(90) { c.videoRotationAngle = 90 }
      } else if c.isVideoOrientationSupported {
        c.videoOrientation = .portrait
      }
    }
    session.commitConfiguration()

    if (try? device.lockForConfiguration()) != nil {
      if device.isFocusModeSupported(.continuousAutoFocus) { device.focusMode = .continuousAutoFocus }
      if device.isExposureModeSupported(.continuousAutoExposure) { device.exposureMode = .continuousAutoExposure }
      if device.isAutoFocusRangeRestrictionSupported { device.autoFocusRangeRestriction = .near }
      device.unlockForConfiguration()
    }
    configured = true
  }

  private func applyTorch() {
    guard let d = device, d.hasTorch, session.isRunning else { return }
    if (try? d.lockForConfiguration()) != nil {
      d.torchMode = wantsTorch ? .on : .off
      d.unlockForConfiguration()
    }
  }

  /// Focal length in pixels for an image whose long side is `longSide`.
  private func focalPx(longSide: Int) -> Float {
    guard let fov = device?.activeFormat.videoFieldOfView, fov > 1 else { return 0 }
    let half = Double(fov) * .pi / 360
    return Float(Double(longSide) / 2 / tan(half))
  }

  // MARK: - Live analysis

  func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    let now = CACurrentMediaTime()
    if now - lastRun < analysisInterval { return }
    lastRun = now
    guard let pb = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    CVPixelBufferLockBaseAddress(pb, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(pb) else { return }
    let w = CVPixelBufferGetWidth(pb), h = CVPixelBufferGetHeight(pb)
    let stride = CVPixelBufferGetBytesPerRow(pb)
    let result = NXCVBridge.detect(
      base.assumingMemoryBound(to: UInt8.self), width: Int32(w), height: Int32(h), stride: Int32(stride),
      format: .BGRA, live: true, prior: trackedCorners) as? [String: Any] ?? [:]
    if (result["found"] as? Bool) == true, let corners = result["corners"] as? [[NSNumber]] {
      trackedCorners = corners
    } else {
      trackedCorners = nil
    }
    var payload = BoundaryCoding.normalized(result, width: w, height: h)
    payload["frameWidth"] = w
    payload["frameHeight"] = h
    DispatchQueue.main.async { [weak self] in self?.onDocument(payload) }
  }

  // MARK: - Capture

  func takePicture(_ promise: Promise) {
    sessionQueue.async { [weak self] in
      guard let self, self.session.isRunning else {
        promise.reject("ERR_CAMERA", "Camera is not running")
        return
      }
      let settings: AVCapturePhotoSettings
      if self.photoOutput.availablePhotoCodecTypes.contains(.jpeg) {
        settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
      } else {
        settings = AVCapturePhotoSettings()
      }
      settings.photoQualityPrioritization = .balanced
      if self.photoOutput.supportedFlashModes.contains(.off) { settings.flashMode = .off }
      DispatchQueue.main.async { self.pending[settings.uniqueID] = promise }
      self.photoOutput.capturePhoto(with: settings, delegate: self)
    }
  }

  func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
    let id = photo.resolvedSettings.uniqueID
    let finish: (Promise) -> Void = { [weak self] promise in
      guard let self else { return }
      if let error {
        promise.reject("ERR_CAPTURE", error.localizedDescription)
        return
      }
      guard let data = photo.fileDataRepresentation() else {
        promise.reject("ERR_CAPTURE", "No photo data")
        return
      }
      let url = NexscanImageIO.outputURL(nil, prefix: "capture")
      do {
        try data.write(to: url)
        let size = NexscanImageIO.uprightSize(url.absoluteString) ?? (0, 0)
        promise.resolve([
          "uri": url.absoluteString,
          "width": size.0,
          "height": size.1,
          "focalPx": self.focalPx(longSide: max(size.0, size.1)),
        ])
      } catch {
        promise.reject("ERR_CAPTURE", error.localizedDescription)
      }
    }
    DispatchQueue.main.async { [weak self] in
      guard let self, let promise = self.pending.removeValue(forKey: id) else { return }
      DispatchQueue.global(qos: .userInitiated).async { finish(promise) }
    }
  }
}

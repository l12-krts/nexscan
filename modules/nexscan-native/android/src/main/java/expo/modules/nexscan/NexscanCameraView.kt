package expo.modules.nexscan

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.util.Size
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.camera2.interop.ExperimentalCamera2Interop
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.max

/**
 * Back-camera preview (CameraX PreviewView, fill-centre) with live document
 * detection on a 4:3 analysis stream and full-quality capture.
 *
 * `onDocument` reports corners normalised to the upright analysis frame plus
 * the frame size, so JS maps them onto the aspect-filled preview the same way
 * on both platforms.
 */
class NexscanCameraView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true

  private val onDocument by EventDispatcher()
  private val onCameraReady by EventDispatcher()
  private val onCameraError by EventDispatcher()

  private val previewView = PreviewView(context).apply {
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    scaleType = PreviewView.ScaleType.FILL_CENTER
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
  }
  private val analysisExecutor: ExecutorService = Executors.newSingleThreadExecutor()
  private val captureExecutor: ExecutorService = Executors.newSingleThreadExecutor()
  private var provider: ProcessCameraProvider? = null
  private var camera: Camera? = null
  private var imageCapture: ImageCapture? = null
  private var wantsActive = true
  private var wantsTorch = false
  private var bound = false
  private var lastRun = 0L
  /** Page found in the previous analysed frame (raw frame pixels), fed back as a tracking prior. */
  private var tracked: FloatArray? = null
  private var frameBuffer: ByteBuffer? = null
  private var focalPerLongSide = 0f // focal length divided by the sensor's long side (unitless)

  init {
    addView(previewView)
    post { bindIfPossible() }
  }

  fun setActive(on: Boolean) {
    wantsActive = on
    if (on) bindIfPossible() else unbind()
  }

  fun setTorch(on: Boolean) {
    wantsTorch = on
    camera?.cameraControl?.enableTorch(on)
  }

  fun shutdown() {
    unbind()
    analysisExecutor.shutdown()
    captureExecutor.shutdown()
  }

  private fun unbind() {
    provider?.unbindAll()
    bound = false
    camera = null
    imageCapture = null
  }

  private fun bindIfPossible() {
    if (bound || !wantsActive) return
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
      return
    }
    val owner = appContext.currentActivity as? LifecycleOwner
    if (owner == null) {
      onCameraError(mapOf("message" to "Camera needs an active screen."))
      return
    }
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener({
      try {
        val p = future.get()
        provider = p
        val fourThree = AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY
        val previewSel = ResolutionSelector.Builder().setAspectRatioStrategy(fourThree).build()
        val analysisSel = ResolutionSelector.Builder()
          .setAspectRatioStrategy(fourThree)
          .setResolutionStrategy(ResolutionStrategy(Size(640, 480), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
          .build()
        val captureSel = ResolutionSelector.Builder()
          .setAspectRatioStrategy(fourThree)
          .setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY)
          .build()
        val preview = Preview.Builder().setResolutionSelector(previewSel).build().also {
          it.setSurfaceProvider(previewView.surfaceProvider)
        }
        val analysis = ImageAnalysis.Builder()
          .setResolutionSelector(analysisSel)
          .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
          .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
          .build()
        analysis.setAnalyzer(analysisExecutor) { image -> analyze(image) }
        val capture = ImageCapture.Builder()
          .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
          .setResolutionSelector(captureSel)
          .setJpegQuality(95)
          .build()
        p.unbindAll()
        val cam = p.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis, capture)
        camera = cam
        imageCapture = capture
        bound = true
        cam.cameraControl.enableTorch(wantsTorch)
        focalPerLongSide = readFocal(cam)
        onCameraReady(mapOf())
      } catch (e: Exception) {
        onCameraError(mapOf("message" to (e.message ?: "Camera failed to start")))
      }
    }, ContextCompat.getMainExecutor(context))
  }

  @androidx.annotation.OptIn(ExperimentalCamera2Interop::class)
  private fun readFocal(cam: Camera): Float = try {
    val info = Camera2CameraInfo.from(cam.cameraInfo)
    val focal = info.getCameraCharacteristic(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull() ?: 0f
    val sensor = info.getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)
    if (sensor != null && focal > 0f) focal / max(sensor.width, sensor.height) else 0f
  } catch (_: Exception) {
    0f
  }

  private fun analyze(image: ImageProxy) {
    // Five outline updates a second: smooth to the eye, light on the battery.
    val now = System.currentTimeMillis()
    if (now - lastRun < ANALYSIS_INTERVAL_MS) {
      image.close()
      return
    }
    lastRun = now
    try {
      val plane = image.planes[0]
      val w = image.width
      val h = image.height
      val stride = plane.rowStride
      val src = plane.buffer
      // CameraX buffers aren't guaranteed direct; copy into a reusable direct buffer.
      val needed = stride * h
      var buf = frameBuffer
      if (buf == null || buf.capacity() < needed) {
        buf = ByteBuffer.allocateDirect(needed).order(ByteOrder.nativeOrder())
        frameBuffer = buf
      }
      buf!!.clear()
      src.rewind()
      buf.put(src)
      buf.rewind()
      val result = NexcvJni.detect(buf, w, h, stride, true, tracked)
      tracked = if (result.size >= 11 && result[0] > 0.5f) result.copyOfRange(3, 11) else null
      val rotation = image.imageInfo.rotationDegrees
      val map = BoundaryCoding.toMap(result, w, h).toMutableMap()
      val (uw, uh) = if (rotation == 90 || rotation == 270) Pair(h, w) else Pair(w, h)
      rotateBoundary(map, rotation)
      map["frameWidth"] = uw
      map["frameHeight"] = uh
      post { onDocument(map) }
    } catch (_: Exception) {
    } finally {
      image.close()
    }
  }

  /** Rotate normalised points clockwise by `deg` and keep TL,TR,BR,BL order. */
  @Suppress("UNCHECKED_CAST")
  private fun rotateBoundary(map: MutableMap<String, Any>, deg: Int) {
    if (deg == 0) return
    fun rot(p: List<Double>): List<Double> = when (deg) {
      90 -> listOf(1 - p[1], p[0])
      180 -> listOf(1 - p[0], 1 - p[1])
      270 -> listOf(p[1], 1 - p[0])
      else -> p
    }
    val corners = (map["corners"] as? List<List<Double>>)?.map(::rot) ?: return
    // After rotating, the corner that is top-left is the one with the smallest x+y.
    val start = corners.indices.minByOrNull { corners[it][0] + corners[it][1] } ?: 0
    map["corners"] = (0 until 4).map { corners[(start + it) % 4] }
    // Edges: rotate points; edge order shifts with the corners.
    val edges = listOf("top", "right", "bottom", "left").map { (map[it] as? List<List<Double>>)?.map(::rot) ?: emptyList() }
    // In clockwise order with consistent direction: top(TL->TR), right(TR->BR), bottom reversed(BR->BL), left reversed(BL->TL)
    val cw = listOf(edges[0], edges[1], edges[2].reversed(), edges[3].reversed())
    val shifted = (0 until 4).map { cw[(start + it) % 4] }
    map["top"] = shifted[0]
    map["right"] = shifted[1]
    map["bottom"] = shifted[2].reversed()
    map["left"] = shifted[3].reversed()
  }

  fun takePicture(promise: Promise) {
    val capture = imageCapture
    if (capture == null) {
      promise.reject(CodedException("ERR_CAMERA", "Camera is not running", null))
      return
    }
    val file = NexscanImages.outputFile(context, null, "capture")
    val opts = ImageCapture.OutputFileOptions.Builder(file).build()
    capture.takePicture(opts, captureExecutor, object : ImageCapture.OnImageSavedCallback {
      override fun onImageSaved(output: ImageCapture.OutputFileResults) {
        val uri = "file://${file.absolutePath}"
        val (w, h) = NexscanImages.uprightSize(uri)
        promise.resolve(
          mapOf("uri" to uri, "width" to w, "height" to h, "focalPx" to (focalPerLongSide * max(w, h)).toDouble())
        )
      }

      override fun onError(exception: ImageCaptureException) {
        promise.reject(CodedException("ERR_CAPTURE", exception.message ?: "Capture failed", exception))
      }
    })
  }

  companion object {
    private const val ANALYSIS_INTERVAL_MS = 200L
  }
}

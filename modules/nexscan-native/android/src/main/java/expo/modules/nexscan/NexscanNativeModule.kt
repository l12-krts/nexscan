package expo.modules.nexscan

import android.Manifest
import android.content.Context
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.interfaces.permissions.Permissions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.max

class NexscanNativeModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw CodedException("ERR_CONTEXT", "React context is not available", null)

  override fun definition() = ModuleDefinition {
    Name("NexscanNative")

    AsyncFunction("getCameraPermissionAsync") { promise: Promise ->
      Permissions.getPermissionsWithPermissionsManager(appContext.permissions, promise, Manifest.permission.CAMERA)
    }

    AsyncFunction("requestCameraPermissionAsync") { promise: Promise ->
      Permissions.askForPermissionsWithPermissionsManager(appContext.permissions, promise, Manifest.permission.CAMERA)
    }

    AsyncFunction("detectDocumentAsync") { uri: String ->
      val img = NexscanImages.load(uri, 4096)
      val (fw, fh) = NexscanImages.uprightSize(uri)
      val result = NexcvJni.detect(img.buffer, img.width, img.height, img.stride, false, null)
      mapOf(
        "width" to fw,
        "height" to fh,
        "focalPx" to NexscanImages.focalPx(uri).toDouble(),
        "boundary" to BoundaryCoding.toMap(result, img.width, img.height)
      )
    }

    AsyncFunction("refineBoundaryAsync") { uri: String, corners: List<List<Double>> ->
      if (corners.size != 4) throw CodedException("ERR_ARGS", "Expected 4 corners", null)
      val img = NexscanImages.load(uri, 2400)
      val px = FloatArray(8)
      for (i in 0 until 4) {
        px[2 * i] = (corners[i][0] * img.width).toFloat()
        px[2 * i + 1] = (corners[i][1] * img.height).toFloat()
      }
      val result = NexcvJni.refine(img.buffer, img.width, img.height, img.stride, px)
      BoundaryCoding.toMap(result, img.width, img.height)
    }

    AsyncFunction("flattenPageAsync") { uri: String, boundary: Map<String, Any?>, options: Map<String, Any?> ->
      val img = NexscanImages.load(uri, 4096)
      val maxSide = (options["maxSide"] as? Number)?.toInt() ?: 3508
      var focal = (options["focalPx"] as? Number)?.toFloat() ?: 0f
      if (focal > 0f) {
        val (fw, fh) = NexscanImages.uprightSize(uri)
        focal *= max(img.width, img.height).toFloat() / max(fw, fh).toFloat()
      }
      val flattenCurl = options["flattenCurl"] as? Boolean ?: true
      val b = BoundaryCoding.fromMap(boundary, img.width, img.height)
      val size = NexcvJni.flattenSize(img.width, img.height, b, focal, maxSide, flattenCurl)
      if (size[0] <= 0 || size[1] <= 0) throw CodedException("ERR_FLATTEN", "Invalid page boundary", null)
      val out = RgbaImage.allocate(size[0], size[1])
      if (!NexcvJni.flatten(img.buffer, img.width, img.height, img.stride, b, focal, flattenCurl, out.buffer, size[0], size[1])) {
        throw CodedException("ERR_FLATTEN", "Could not flatten page", null)
      }
      val file = NexscanImages.outputFile(context, options["outputUri"] as? String, "flat")
      NexscanImages.writeJpeg(out, file, 92)
      mapOf("uri" to "file://${file.absolutePath}", "width" to size[0], "height" to size[1])
    }

    AsyncFunction("applyColorAsync") { uri: String, options: Map<String, Any?> ->
      val maxSide = (options["maxSide"] as? Number)?.toInt() ?: 0
      val img = NexscanImages.load(uri, maxSide)
      NexcvJni.enhance(
        img.buffer, img.width, img.height,
        (options["mode"] as? Number)?.toInt() ?: 1,
        (options["brightness"] as? Number)?.toFloat() ?: 0f,
        (options["contrast"] as? Number)?.toFloat() ?: 0f,
        (options["temperature"] as? Number)?.toFloat() ?: 0f
      )
      val quality = (((options["quality"] as? Number)?.toDouble() ?: 0.9) * 100).toInt()
      val file = NexscanImages.outputFile(context, options["outputUri"] as? String, "page")
      NexscanImages.writeJpeg(img, file, quality)
      mapOf("uri" to "file://${file.absolutePath}", "width" to img.width, "height" to img.height)
    }

    // ML Kit's bundled Latin model: English and the Latin-script European languages.
    AsyncFunction("supportedOcrLanguagesAsync") {
      listOf("ca", "cs", "da", "de", "en", "es", "et", "fi", "fr", "hr", "hu", "it", "lt", "lv", "nl", "no", "pl", "pt", "ro", "sk", "sl", "sv", "tr")
    }

    AsyncFunction("recognizeTextAsync") { uri: String, languages: List<String>, promise: Promise ->
      try {
        val bmp = NexscanImages.loadBitmap(uri, 3000)
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        recognizer.process(InputImage.fromBitmap(bmp, 0))
          .addOnSuccessListener { text ->
            val w = bmp.width.toDouble()
            val h = bmp.height.toDouble()
            val lines = text.textBlocks.flatMap { block ->
              block.lines.map { line ->
                val r = line.boundingBox
                mapOf(
                  "text" to line.text,
                  "confidence" to line.confidence.toDouble(),
                  "x" to (r?.left ?: 0) / w,
                  "y" to (r?.top ?: 0) / h,
                  "width" to (r?.width() ?: 0) / w,
                  "height" to (r?.height() ?: 0) / h
                )
              }
            }
            promise.resolve(
              mapOf("lines" to lines, "engine" to "mlkit", "languages" to languages, "width" to bmp.width, "height" to bmp.height)
            )
            recognizer.close()
          }
          .addOnFailureListener { e ->
            promise.reject(CodedException("ERR_OCR", e.message ?: "Text recognition failed", e))
            recognizer.close()
          }
      } catch (e: Exception) {
        promise.reject(CodedException("ERR_OCR", e.message ?: "Text recognition failed", e))
      }
    }

    View(NexscanCameraView::class) {
      Events("onDocument", "onCameraReady", "onCameraError")

      Prop("torch") { view: NexscanCameraView, on: Boolean ->
        view.setTorch(on)
      }

      Prop("active") { view: NexscanCameraView, on: Boolean ->
        view.setActive(on)
      }

      AsyncFunction("takePictureAsync") { view: NexscanCameraView, promise: Promise ->
        view.takePicture(promise)
      }

      OnViewDestroys { view: NexscanCameraView ->
        view.shutdown()
      }
    }
  }
}

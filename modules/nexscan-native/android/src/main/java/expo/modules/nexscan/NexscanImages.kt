package expo.modules.nexscan

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import kotlin.math.max
import kotlin.math.sqrt

/** Upright RGBA8888 pixels in a direct buffer (what the C++ core reads). */
class RgbaImage(val buffer: ByteBuffer, val width: Int, val height: Int) {
  val stride: Int get() = width * 4

  fun toBitmap(): Bitmap {
    val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    buffer.rewind()
    bmp.copyPixelsFromBuffer(buffer)
    buffer.rewind()
    return bmp
  }

  companion object {
    fun allocate(width: Int, height: Int): RgbaImage {
      val buf = ByteBuffer.allocateDirect(width * height * 4).order(ByteOrder.nativeOrder())
      return RgbaImage(buf, width, height)
    }

    fun fromBitmap(src: Bitmap): RgbaImage {
      val bmp = if (src.config == Bitmap.Config.ARGB_8888) src else src.copy(Bitmap.Config.ARGB_8888, false)
      val img = allocate(bmp.width, bmp.height)
      bmp.copyPixelsToBuffer(img.buffer)
      img.buffer.rewind()
      return img
    }
  }
}

object NexscanImages {
  fun file(uri: String): File {
    val u = Uri.parse(uri)
    return File(if (u.scheme == null) uri else (u.path ?: uri))
  }

  private fun exifRotation(f: File): Int = try {
    when (ExifInterface(f.absolutePath).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
      ExifInterface.ORIENTATION_ROTATE_90, ExifInterface.ORIENTATION_TRANSPOSE -> 90
      ExifInterface.ORIENTATION_ROTATE_180 -> 180
      ExifInterface.ORIENTATION_ROTATE_270, ExifInterface.ORIENTATION_TRANSVERSE -> 270
      else -> 0
    }
  } catch (_: Exception) {
    0
  }

  /** Pixel size after EXIF rotation. */
  fun uprightSize(uri: String): Pair<Int, Int> {
    val f = file(uri)
    val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(f.absolutePath, o)
    val rot = exifRotation(f)
    return if (rot == 90 || rot == 270) Pair(o.outHeight, o.outWidth) else Pair(o.outWidth, o.outHeight)
  }

  /** Focal length in pixels for the upright image, from the 35mm-equivalent EXIF tag. */
  fun focalPx(uri: String): Float = try {
    val f35 = ExifInterface(file(uri).absolutePath).getAttributeInt(ExifInterface.TAG_FOCAL_LENGTH_IN_35MM_FILM, 0)
    if (f35 <= 0) 0f else {
      val (w, h) = uprightSize(uri)
      (f35 * sqrt((w.toDouble() * w + h.toDouble() * h)) / 43.27).toFloat()
    }
  } catch (_: Exception) {
    0f
  }

  /** Decode upright, optionally downscaled so the long side <= maxSide. */
  fun load(uri: String, maxSide: Int = 0): RgbaImage = RgbaImage.fromBitmap(loadBitmap(uri, maxSide))

  fun loadBitmap(uri: String, maxSide: Int = 0): Bitmap {
    val f = file(uri)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(f.absolutePath, bounds)
    val long = max(bounds.outWidth, bounds.outHeight)
    var sample = 1
    if (maxSide > 0) while (long / (sample * 2) >= maxSide) sample *= 2
    val opts = BitmapFactory.Options().apply {
      inSampleSize = sample
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    var bmp = BitmapFactory.decodeFile(f.absolutePath, opts) ?: throw IllegalArgumentException("Cannot decode $uri")
    val rot = exifRotation(f)
    val curLong = max(bmp.width, bmp.height)
    val scale = if (maxSide in 1 until curLong) maxSide.toFloat() / curLong else 1f
    if (rot != 0 || scale != 1f) {
      val m = Matrix().apply {
        postScale(scale, scale)
        postRotate(rot.toFloat())
      }
      val r = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
      if (r != bmp) bmp.recycle()
      bmp = r
    }
    return bmp
  }

  fun writeJpeg(img: RgbaImage, out: File, quality: Int = 90) {
    out.parentFile?.mkdirs()
    val bmp = img.toBitmap()
    FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.JPEG, quality, it) }
    bmp.recycle()
  }

  fun outputFile(context: Context, requested: String?, prefix: String): File {
    if (!requested.isNullOrEmpty()) return file(requested)
    val dir = File(context.cacheDir, "nexscan").apply { mkdirs() }
    return File(dir, "$prefix-${UUID.randomUUID()}.jpg")
  }
}

/** Boundary conversions between the C++ float encoding (pixels) and JS maps (0..1). */
object BoundaryCoding {
  private val edges = listOf("top", "right", "bottom", "left")

  fun toMap(v: FloatArray, width: Int, height: Int): Map<String, Any> {
    val sx = 1.0 / max(1, width)
    val sy = 1.0 / max(1, height)
    val out = mutableMapOf<String, Any>()
    if (v.size < 11) return mapOf("found" to false)
    out["found"] = v[0] > 0.5f
    out["confidence"] = v[1].toDouble()
    out["curved"] = v[2] > 0.5f
    out["corners"] = (0 until 4).map { listOf(v[3 + 2 * it] * sx, v[4 + 2 * it] * sy) }
    var k = 11
    for (e in edges) {
      if (k >= v.size) break
      val n = v[k++].toInt()
      out[e] = (0 until n).map { i -> listOf(v[k + 2 * i] * sx, v[k + 2 * i + 1] * sy) }
      k += 2 * n
    }
    return out
  }

  @Suppress("UNCHECKED_CAST")
  private fun points(any: Any?): List<Pair<Double, Double>> =
    (any as? List<Any?>)?.mapNotNull { p ->
      val l = p as? List<Any?> ?: return@mapNotNull null
      if (l.size < 2) null else Pair((l[0] as Number).toDouble(), (l[1] as Number).toDouble())
    } ?: emptyList()

  fun fromMap(m: Map<String, Any?>, width: Int, height: Int): FloatArray {
    val out = ArrayList<Float>()
    out.add(if (m["found"] as? Boolean != false) 1f else 0f)
    out.add(((m["confidence"] as? Number)?.toFloat()) ?: 1f)
    val corners = points(m["corners"])
    val edgePts = edges.map { points(m[it]) }
    val haveEdges = edgePts.all { it.size >= 2 }
    out.add(if (haveEdges && m["curved"] == true) 1f else 0f)
    for (i in 0 until 4) {
      val c = corners.getOrElse(i) { Pair(0.0, 0.0) }
      out.add((c.first * width).toFloat())
      out.add((c.second * height).toFloat())
    }
    // Straight edges between corners when the curves are missing.
    val fallback = listOf(listOf(0, 1), listOf(1, 2), listOf(3, 2), listOf(0, 3))
    for ((idx, e) in edgePts.withIndex()) {
      val pts = if (haveEdges) e else fallback[idx].map { corners.getOrElse(it) { Pair(0.0, 0.0) } }
      out.add(pts.size.toFloat())
      for (p in pts) {
        out.add((p.first * width).toFloat())
        out.add((p.second * height).toFloat())
      }
    }
    return out.toFloatArray()
  }
}

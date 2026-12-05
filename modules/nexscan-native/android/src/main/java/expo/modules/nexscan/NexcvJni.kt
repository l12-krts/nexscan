package expo.modules.nexscan

import java.nio.ByteBuffer

/** Native entry points of the C++ vision core (see android/src/main/cpp). */
object NexcvJni {
  init {
    System.loadLibrary("nexscan")
  }

  external fun detect(rgba: ByteBuffer, width: Int, height: Int, stride: Int, live: Boolean, prior: FloatArray?): FloatArray

  external fun refine(rgba: ByteBuffer, width: Int, height: Int, stride: Int, corners: FloatArray): FloatArray

  external fun flattenSize(
    width: Int, height: Int, boundary: FloatArray, focalPx: Float, maxSide: Int, flattenCurl: Boolean
  ): IntArray

  external fun flatten(
    rgba: ByteBuffer, width: Int, height: Int, stride: Int, boundary: FloatArray, focalPx: Float,
    flattenCurl: Boolean, out: ByteBuffer, outWidth: Int, outHeight: Int
  ): Boolean

  external fun enhance(
    rgba: ByteBuffer, width: Int, height: Int, mode: Int, brightness: Float, contrast: Float, temperature: Float
  )
}

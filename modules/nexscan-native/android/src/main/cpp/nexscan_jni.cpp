// JNI bridge for the Nexscan vision core. Pixel buffers are direct
// ByteBuffers holding RGBA8888 (Android Bitmap ARGB_8888 memory layout).
#include <jni.h>

#include <algorithm>
#include <vector>

#include "nexcv.h"
#include "nexcv_codec.h"

using namespace nexcv;

namespace {

jfloatArray toJava(JNIEnv* env, const std::vector<float>& v) {
  jfloatArray arr = env->NewFloatArray(jsize(v.size()));
  env->SetFloatArrayRegion(arr, 0, jsize(v.size()), v.data());
  return arr;
}

std::vector<float> fromJava(JNIEnv* env, jfloatArray arr) {
  jsize n = env->GetArrayLength(arr);
  std::vector<float> v(static_cast<size_t>(n));
  env->GetFloatArrayRegion(arr, 0, n, v.data());
  return v;
}

const uint8_t* pixels(JNIEnv* env, jobject buf) {
  return static_cast<const uint8_t*>(env->GetDirectBufferAddress(buf));
}

}  // namespace

extern "C" {

JNIEXPORT jfloatArray JNICALL Java_expo_modules_nexscan_NexcvJni_detect(JNIEnv* env, jobject, jobject buf, jint w,
                                                                        jint h, jint stride, jboolean live,
                                                                        jfloatArray prior) {
  const uint8_t* data = pixels(env, buf);
  if (!data) return toJava(env, encodeBoundary(Boundary{}));
  ImageView v{data, w, h, stride, PixelFormat::RGBA};
  DetectOptions o;
  if (live) {
    o.refineEdges = false;
    o.processingSize = 384;
  }
  if (prior) {
    auto pr = fromJava(env, prior);
    if (pr.size() >= 8) {
      o.hasPrior = true;
      for (int i = 0; i < 4; ++i) o.prior[i] = {pr[2 * i], pr[2 * i + 1]};
    }
  }
  return toJava(env, encodeBoundary(detect(v, o)));
}

JNIEXPORT jfloatArray JNICALL Java_expo_modules_nexscan_NexcvJni_refine(JNIEnv* env, jobject, jobject buf, jint w,
                                                                        jint h, jint stride, jfloatArray corners) {
  auto c = fromJava(env, corners);
  const uint8_t* data = pixels(env, buf);
  if (!data || c.size() < 8) return toJava(env, encodeBoundary(Boundary{}));
  Pt q[4] = {{c[0], c[1]}, {c[2], c[3]}, {c[4], c[5]}, {c[6], c[7]}};
  ImageView v{data, w, h, stride, PixelFormat::RGBA};
  return toJava(env, encodeBoundary(refine(v, q)));
}

// Returns [outWidth, outHeight] for the flattened page.
JNIEXPORT jintArray JNICALL Java_expo_modules_nexscan_NexcvJni_flattenSize(JNIEnv* env, jobject, jint w, jint h,
                                                                           jfloatArray boundary, jfloat focal,
                                                                           jint maxSide, jboolean flattenCurl) {
  auto bv = fromJava(env, boundary);
  Boundary b;
  int ow = 0, oh = 0;
  if (decodeBoundary(bv.data(), bv.size(), b)) {
    MeshOptions mo;
    mo.focalPx = focal;
    mo.flattenCurves = flattenCurl;
    mo.cols = mo.rows = 8;  // aspect only
    Mesh m = buildMesh(b, w, h, mo);
    outputSize(b, m.aspect, maxSide > 0 ? maxSide : 3508, ow, oh);
  }
  jint res[2] = {ow, oh};
  jintArray arr = env->NewIntArray(2);
  env->SetIntArrayRegion(arr, 0, 2, res);
  return arr;
}

JNIEXPORT jboolean JNICALL Java_expo_modules_nexscan_NexcvJni_flatten(JNIEnv* env, jobject, jobject src, jint w, jint h,
                                                                      jint stride, jfloatArray boundary, jfloat focal,
                                                                      jboolean flattenCurl, jobject dst, jint ow,
                                                                      jint oh) {
  auto bv = fromJava(env, boundary);
  Boundary b;
  if (!decodeBoundary(bv.data(), bv.size(), b)) return JNI_FALSE;
  const uint8_t* data = pixels(env, src);
  auto* out = static_cast<uint8_t*>(env->GetDirectBufferAddress(dst));
  if (!data || !out) return JNI_FALSE;
  MeshOptions mo;
  mo.focalPx = focal;
  mo.flattenCurves = flattenCurl;
  Mesh m = buildMesh(b, w, h, mo);
  if (m.src.empty()) return JNI_FALSE;
  ImageView v{data, w, h, stride, PixelFormat::RGBA};
  warp(v, m, ow, oh, out);
  return JNI_TRUE;
}

JNIEXPORT void JNICALL Java_expo_modules_nexscan_NexcvJni_enhance(JNIEnv* env, jobject, jobject buf, jint w, jint h,
                                                                  jint mode, jfloat brightness, jfloat contrast,
                                                                  jfloat temperature) {
  auto* data = static_cast<uint8_t*>(env->GetDirectBufferAddress(buf));
  if (!data) return;
  Adjustments a;
  a.brightness = brightness;
  a.contrast = contrast;
  a.temperature = temperature;
  enhance(data, w, h, ColorMode(std::max(0, std::min(3, int(mode)))), a);
}

}  // extern "C"

// Colour modes for flattened pages.
//
// Auto enhance estimates the paper's illumination per channel (a max filter
// over a low-res copy removes ink, a blur makes it smooth), divides it out so
// shadows and colour casts vanish and paper becomes white, then sets a black
// point from the darkest ink so text is crisp without crushing photos.
#include <algorithm>
#include <cmath>

#include "nexcv_internal.h"

namespace nexcv {

using namespace detail;

namespace {

void maxFilter(Plane& p, int r) {
  if (r <= 0) return;
  std::vector<float> tmp(p.d.size());
  const int w = p.w, h = p.h;
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x) {
      float m = 0;
      for (int i = std::max(0, x - r); i <= std::min(w - 1, x + r); ++i) m = std::max(m, p.d[size_t(y) * w + i]);
      tmp[size_t(y) * w + x] = m;
    }
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x) {
      float m = 0;
      for (int i = std::max(0, y - r); i <= std::min(h - 1, y + r); ++i) m = std::max(m, tmp[size_t(i) * w + x]);
      p.d[size_t(y) * w + x] = m;
    }
}

// Low-res per-channel paper illumination estimate.
void estimatePaper(const uint8_t* rgba, int w, int h, Plane bg[3]) {
  const int L = 192;
  float s = std::min(1.f, float(L) / std::max(w, h));
  int sw = std::max(1, int(w * s)), sh = std::max(1, int(h * s));
  for (int c = 0; c < 3; ++c) bg[c] = Plane(sw, sh);
  for (int y = 0; y < sh; ++y)
    for (int x = 0; x < sw; ++x) {
      int x0 = int(x / s), x1 = std::min(w, int((x + 1) / s));
      int y0 = int(y / s), y1 = std::min(h, int((y + 1) / s));
      // Use a high percentile-ish value (max of a few taps) to skip ink.
      float acc[3] = {0, 0, 0};
      int n = 0;
      int stepX = std::max(1, (x1 - x0) / 3), stepY = std::max(1, (y1 - y0) / 3);
      for (int yy = y0; yy < y1; yy += stepY)
        for (int xx = x0; xx < x1; xx += stepX) {
          const uint8_t* p = rgba + (size_t(yy) * w + xx) * 4;
          for (int c = 0; c < 3; ++c) acc[c] = std::max(acc[c], float(p[c]));
          n++;
        }
      for (int c = 0; c < 3; ++c) bg[c].at(x, y) = n ? acc[c] : 255;
    }
  int r = std::max(2, int(std::max(sw, sh) * 0.04f));
  for (int c = 0; c < 3; ++c) {
    maxFilter(bg[c], r);
    gaussianBlur(bg[c], r * 1.5f);
  }
}

inline uint8_t clamp8(float v) { return uint8_t(std::min(255.f, std::max(0.f, v + 0.5f))); }

}  // namespace

void enhance(uint8_t* rgba, int w, int h, ColorMode mode, const Adjustments& adj) {
  const size_t n = size_t(w) * h;
  if (mode != ColorMode::Original) {
    Plane bg[3];
    estimatePaper(rgba, w, h, bg);
    const float sx = float(bg[0].w) / w, sy = float(bg[0].h) / h;
    // Normalise illumination.
    std::vector<float> lum(mode == ColorMode::Original ? 0 : n);
    for (int y = 0; y < h; ++y)
      for (int x = 0; x < w; ++x) {
        uint8_t* p = rgba + (size_t(y) * w + x) * 4;
        float fx = (x + 0.5f) * sx - 0.5f, fy = (y + 0.5f) * sy - 0.5f;
        float v[3];
        for (int c = 0; c < 3; ++c) {
          float b = std::max(24.f, bg[c].bilinear(fx, fy));
          v[c] = std::min(255.f, p[c] / b * 255.f);
        }
        p[0] = clamp8(v[0]), p[1] = clamp8(v[1]), p[2] = clamp8(v[2]);
        lum[size_t(y) * w + x] = 0.299f * v[0] + 0.587f * v[1] + 0.114f * v[2];
      }
    // Black point from the darkest 1.5% (ink), white point fixed at paper.
    std::vector<float> sample;
    for (size_t k = 0; k < n; k += 13) sample.push_back(lum[k]);
    float black = std::min(140.f, percentile(sample, 0.015f));
    float white = std::max(black + 40.f, std::min(250.f, percentile(sample, 0.6f)));
    if (mode == ColorMode::Enhance) {
      for (size_t k = 0; k < n; ++k) {
        uint8_t* p = rgba + k * 4;
        float L = lum[k];
        float Ln = std::min(1.f, std::max(0.f, (L - black) / (white - black)));
        // gentle S-curve that keeps highlights pure white and deepens ink
        float Lc = Ln < 0.5f ? 2 * Ln * Ln : 1 - 2 * (1 - Ln) * (1 - Ln);
        // Deepen neutral ink; keep coloured graphics close to linear so a
        // purple box stays purple instead of turning black.
        float mx = std::max(p[0], std::max(p[1], p[2])), mn = std::min(p[0], std::min(p[1], p[2]));
        float chroma = std::min(1.f, (mx - mn) / std::max(24.f, mx) * 2.5f);
        float curve = 0.6f * (1 - chroma);
        Lc = (1 - curve) * std::sqrt(Ln) * (chroma) + (1 - curve) * Ln * (1 - chroma) + curve * Lc;
        float target = Lc * 255.f;
        float ratio = L > 1 ? target / L : 0;
        // keep colour (scale channels), with a small saturation boost
        float r = p[0] * ratio, g = p[1] * ratio, b = p[2] * ratio;
        float m = (r + g + b) / 3;
        const float sat = 1.18f;
        p[0] = clamp8(m + (r - m) * sat);
        p[1] = clamp8(m + (g - m) * sat);
        p[2] = clamp8(m + (b - m) * sat);
      }
    } else if (mode == ColorMode::Grayscale) {
      for (size_t k = 0; k < n; ++k) {
        float Ln = std::min(1.f, std::max(0.f, (lum[k] - black) / (white - black)));
        uint8_t v = clamp8(std::pow(Ln, 1.15f) * 255.f);
        uint8_t* p = rgba + k * 4;
        p[0] = p[1] = p[2] = v;
      }
    } else {  // BlackWhite: local-mean adaptive threshold with a soft ramp
      Plane L(w, h);
      for (size_t k = 0; k < n; ++k) L.d[k] = lum[k];
      Plane mean = L;
      // box blur via two gaussian passes approximates local mean
      gaussianBlur(mean, std::max(4.f, std::max(w, h) / 90.f));
      for (size_t k = 0; k < n; ++k) {
        float t = std::min(mean.d[k] * 0.86f, white - 0.18f * (white - black));
        // solid dark regions (photos, filled boxes) stay black even where the
        // local mean has adapted to them
        t = std::max(t, black + 0.38f * (white - black));
        float d = (lum[k] - t) / 10.f;
        float v = 1 / (1 + std::exp(-d));
        uint8_t* p = rgba + k * 4;
        p[0] = p[1] = p[2] = clamp8(v * 255.f);
      }
    }
  }
  // Manual adjustments.
  if (adj.brightness != 0 || adj.contrast != 0 || adj.temperature != 0) {
    const float bOff = adj.brightness * 70.f;
    const float cMul = adj.contrast >= 0 ? 1 + adj.contrast * 1.2f : 1 + adj.contrast * 0.75f;
    const float tR = adj.temperature * 22.f, tB = -adj.temperature * 22.f;
    const bool gray = mode == ColorMode::Grayscale || mode == ColorMode::BlackWhite;
    for (size_t k = 0; k < n; ++k) {
      uint8_t* p = rgba + k * 4;
      float r = (p[0] - 128.f) * cMul + 128.f + bOff;
      float g = (p[1] - 128.f) * cMul + 128.f + bOff;
      float b = (p[2] - 128.f) * cMul + 128.f + bOff;
      if (!gray) r += tR, b += tB;
      p[0] = clamp8(r), p[1] = clamp8(g), p[2] = clamp8(b);
    }
  }
}

}  // namespace nexcv

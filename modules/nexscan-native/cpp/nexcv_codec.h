// Flat float encoding of a Boundary, shared by the iOS and Android bridges.
//   [found, confidence, curved, c0x, c0y, c1x, c1y, c2x, c2y, c3x, c3y,
//    nTop, x, y, ..., nRight, ..., nBottom, ..., nLeft, ...]
// Coordinates are in pixels of the image the boundary belongs to.
#pragma once

#include <algorithm>
#include <cmath>
#include <vector>

#include "nexcv.h"

namespace nexcv {

inline std::vector<float> encodeBoundary(const Boundary& b) {
  std::vector<float> v;
  v.push_back(b.found ? 1.f : 0.f);
  v.push_back(b.confidence);
  v.push_back(b.curved ? 1.f : 0.f);
  for (int i = 0; i < 4; ++i) v.push_back(b.corners[i].x), v.push_back(b.corners[i].y);
  for (const auto* e : {&b.top, &b.right, &b.bottom, &b.left}) {
    v.push_back(float(e->size()));
    for (const auto& p : *e) v.push_back(p.x), v.push_back(p.y);
  }
  return v;
}

inline bool decodeBoundary(const float* v, size_t n, Boundary& b) {
  if (n < 11) return false;
  b.found = v[0] > 0.5f;
  b.confidence = v[1];
  b.curved = v[2] > 0.5f;
  for (int i = 0; i < 4; ++i) b.corners[i] = {v[3 + 2 * i], v[4 + 2 * i]};
  size_t k = 11;
  for (auto* e : {&b.top, &b.right, &b.bottom, &b.left}) {
    e->clear();
    if (k >= n) return false;
    size_t m = size_t(v[k++]);
    if (k + 2 * m > n) return false;
    for (size_t i = 0; i < m; ++i, k += 2) e->push_back({v[k], v[k + 1]});
  }
  return true;
}

// Output size for a flattened page: keep the source's resolution (never
// upscale more than slightly), cap the long side.
inline void outputSize(const Boundary& b, float aspect, int maxSide, int& ow, int& oh) {
  auto len = [](const std::vector<Pt>& e, Pt a, Pt c) {
    if (e.size() < 2) return std::hypot(a.x - c.x, a.y - c.y);
    float L = 0;
    for (size_t i = 1; i < e.size(); ++i) L += std::hypot(e[i].x - e[i - 1].x, e[i].y - e[i - 1].y);
    return L;
  };
  float h = 0.5f * (len(b.left, b.corners[0], b.corners[3]) + len(b.right, b.corners[1], b.corners[2]));
  float w = 0.5f * (len(b.top, b.corners[0], b.corners[1]) + len(b.bottom, b.corners[3], b.corners[2]));
  // Use the larger of the measured sizes, shaped by the true aspect.
  float H = std::max(h, w / std::max(0.05f, aspect)) * 1.1f;
  float W = H * aspect;
  float s = std::min(1.f, float(maxSide) / std::max(W, H));
  ow = std::max(16, int(W * s + 0.5f));
  oh = std::max(16, int(H * s + 0.5f));
}

}  // namespace nexcv

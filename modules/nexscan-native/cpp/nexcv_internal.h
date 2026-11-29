// Internal helpers for the Nexscan vision core. Not part of the public API.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

#include "nexcv.h"

namespace nexcv {
namespace detail {

// Single-channel float image.
struct Plane {
  int w = 0, h = 0;
  std::vector<float> d;
  Plane() = default;
  Plane(int w_, int h_, float v = 0) : w(w_), h(h_), d(size_t(w_) * h_, v) {}
  float& at(int x, int y) { return d[size_t(y) * w + x]; }
  float at(int x, int y) const { return d[size_t(y) * w + x]; }
  float clampAt(int x, int y) const {
    x = std::min(std::max(x, 0), w - 1);
    y = std::min(std::max(y, 0), h - 1);
    return d[size_t(y) * w + x];
  }
  float bilinear(float x, float y) const {
    x = std::min(std::max(x, 0.f), float(w - 1));
    y = std::min(std::max(y, 0.f), float(h - 1));
    int x0 = int(x), y0 = int(y);
    int x1 = std::min(x0 + 1, w - 1), y1 = std::min(y0 + 1, h - 1);
    float fx = x - x0, fy = y - y0;
    float a = at(x0, y0), b = at(x1, y0), c = at(x0, y1), e = at(x1, y1);
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
  }
};

// Byte mask.
struct Mask {
  int w = 0, h = 0;
  std::vector<uint8_t> d;
  Mask() = default;
  Mask(int w_, int h_, uint8_t v = 0) : w(w_), h(h_), d(size_t(w_) * h_, v) {}
  uint8_t& at(int x, int y) { return d[size_t(y) * w + x]; }
  uint8_t at(int x, int y) const { return d[size_t(y) * w + x]; }
};

// Three planes in an opponent colour space: L (luma 0..255), A (red-green), B (yellow-blue).
struct Lab3 {
  Plane L, A, B;
};

// Downscale `img` (area-average) so its long side is `longSide` (never upscales)
// and convert to opponent colour planes. Returns the scale factor
// (analysis px per source px).
float loadScaled(const ImageView& img, int longSide, Lab3& out);

void gaussianBlur(Plane& p, float sigma);
void sobel(const Plane& p, Plane& gx, Plane& gy);
// Combined colour gradient: per pixel the channel with the strongest response.
void colorGradient(const Lab3& lab, Plane& gx, Plane& gy, Plane& mag, float chromaWeight = 1.5f);

void dilate(Mask& m, int r);
void erode(Mask& m, int r);

float otsu(const Plane& p, const Mask* valid = nullptr);
float percentile(std::vector<float> v, float q);

struct Component {
  int label = 0;
  int area = 0;
  int minX = 0, minY = 0, maxX = 0, maxY = 0;
  bool touchesBorder = false;
};
// 4-connected components of non-zero mask pixels. labels sized w*h, 0 = background.
std::vector<Component> connectedComponents(const Mask& m, std::vector<int>& labels);

std::vector<Pt> convexHull(std::vector<Pt> pts);
// Reduce a convex polygon to a quadrilateral by repeatedly removing the edge
// whose removal adds the least area. Returns false when it degenerates.
bool hullToQuad(const std::vector<Pt>& hull, Pt quad[4]);
// Order 4 points clockwise starting from top-left (in image coordinates).
void orderQuad(Pt q[4]);

inline float cross(Pt o, Pt a, Pt b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); }
inline float dist(Pt a, Pt b) { return std::hypot(a.x - b.x, a.y - b.y); }
inline Pt lerp(Pt a, Pt b, float t) { return {a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t}; }
float polygonArea(const Pt* p, int n);
bool lineIntersect(Pt p1, Pt d1, Pt p2, Pt d2, Pt& out);

// 3x3 homography helpers (row-major).
struct H3 {
  double m[9];
};
bool homographyFromQuad(const Pt src[4], const Pt dst[4], H3& h);
H3 invert(const H3& h);
Pt apply(const H3& h, Pt p);

// Resample polyline to n points uniformly by arc length.
std::vector<Pt> resample(const std::vector<Pt>& poly, int n);
float polylineLength(const std::vector<Pt>& poly);

}  // namespace detail
}  // namespace nexcv

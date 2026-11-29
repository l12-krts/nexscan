// Image primitives for the Nexscan vision core.
#include <algorithm>
#include <cmath>
#include <limits>
#include <numeric>

#include "nexcv_internal.h"

namespace nexcv {
namespace detail {

static inline void readRGB(const ImageView& img, const uint8_t* px, float& r, float& g, float& b) {
  switch (img.format) {
    case PixelFormat::RGBA:
    case PixelFormat::RGB:
      r = px[0], g = px[1], b = px[2];
      break;
    case PixelFormat::BGRA:
      b = px[0], g = px[1], r = px[2];
      break;
    case PixelFormat::GRAY:
      r = g = b = px[0];
      break;
  }
}

static inline int bytesPerPixel(PixelFormat f) {
  switch (f) {
    case PixelFormat::RGBA:
    case PixelFormat::BGRA:
      return 4;
    case PixelFormat::RGB:
      return 3;
    case PixelFormat::GRAY:
      return 1;
  }
  return 4;
}

float loadScaled(const ImageView& img, int longSide, Lab3& out) {
  const int W = img.width, H = img.height;
  float s = std::min(1.f, float(longSide) / float(std::max(W, H)));
  int w = std::max(1, int(std::lround(W * s)));
  int h = std::max(1, int(std::lround(H * s)));
  out.L = Plane(w, h);
  out.A = Plane(w, h);
  out.B = Plane(w, h);
  const int bpp = bytesPerPixel(img.format);
  const float sx = float(W) / w, sy = float(H) / h;
  // Box filter, but cap the number of taps per axis so huge photos stay fast.
  const int maxTaps = 4;
  for (int y = 0; y < h; ++y) {
    float fy0 = y * sy, fy1 = (y + 1) * sy;
    int ny = std::min(maxTaps, std::max(1, int(fy1 - fy0)));
    for (int x = 0; x < w; ++x) {
      float fx0 = x * sx, fx1 = (x + 1) * sx;
      int nx = std::min(maxTaps, std::max(1, int(fx1 - fx0)));
      float R = 0, G = 0, B = 0;
      for (int j = 0; j < ny; ++j) {
        int yy = std::min(H - 1, int(fy0 + (j + 0.5f) * (fy1 - fy0) / ny));
        const uint8_t* row = img.data + size_t(yy) * img.stride;
        for (int i = 0; i < nx; ++i) {
          int xx = std::min(W - 1, int(fx0 + (i + 0.5f) * (fx1 - fx0) / nx));
          float r = 0, g = 0, b = 0;
          readRGB(img, row + size_t(xx) * bpp, r, g, b);
          R += r, G += g, B += b;
        }
      }
      float inv = 1.f / (nx * ny);
      R *= inv, G *= inv, B *= inv;
      size_t k = size_t(y) * w + x;
      out.L.d[k] = 0.299f * R + 0.587f * G + 0.114f * B;
      out.A.d[k] = (R - G) * 0.5f;
      out.B.d[k] = ((R + G) * 0.5f - B) * 0.5f;
    }
  }
  return float(w) / W;
}

void gaussianBlur(Plane& p, float sigma) {
  if (sigma <= 0.1f) return;
  int r = std::max(1, int(std::ceil(sigma * 2.5f)));
  std::vector<float> k(2 * r + 1);
  float sum = 0;
  for (int i = -r; i <= r; ++i) sum += (k[i + r] = std::exp(-0.5f * i * i / (sigma * sigma)));
  for (auto& v : k) v /= sum;
  std::vector<float> tmp(p.d.size());
  const int w = p.w, h = p.h;
  for (int y = 0; y < h; ++y) {
    const float* row = &p.d[size_t(y) * w];
    for (int x = 0; x < w; ++x) {
      float acc = 0;
      for (int i = -r; i <= r; ++i) acc += k[i + r] * row[std::min(std::max(x + i, 0), w - 1)];
      tmp[size_t(y) * w + x] = acc;
    }
  }
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      float acc = 0;
      for (int i = -r; i <= r; ++i) acc += k[i + r] * tmp[size_t(std::min(std::max(y + i, 0), h - 1)) * w + x];
      p.d[size_t(y) * w + x] = acc;
    }
  }
}

void sobel(const Plane& p, Plane& gx, Plane& gy) {
  gx = Plane(p.w, p.h);
  gy = Plane(p.w, p.h);
  for (int y = 0; y < p.h; ++y) {
    for (int x = 0; x < p.w; ++x) {
      float a = p.clampAt(x - 1, y - 1), b = p.clampAt(x, y - 1), c = p.clampAt(x + 1, y - 1);
      float d = p.clampAt(x - 1, y), f = p.clampAt(x + 1, y);
      float g = p.clampAt(x - 1, y + 1), hh = p.clampAt(x, y + 1), i = p.clampAt(x + 1, y + 1);
      gx.at(x, y) = (c + 2 * f + i) - (a + 2 * d + g);
      gy.at(x, y) = (g + 2 * hh + i) - (a + 2 * b + c);
    }
  }
}

void colorGradient(const Lab3& lab, Plane& gx, Plane& gy, Plane& mag, float chromaWeight) {
  Plane lx, ly, ax, ay, bx, by;
  sobel(lab.L, lx, ly);
  sobel(lab.A, ax, ay);
  sobel(lab.B, bx, by);
  const int w = lab.L.w, h = lab.L.h;
  gx = Plane(w, h);
  gy = Plane(w, h);
  mag = Plane(w, h);
  for (size_t k = 0; k < gx.d.size(); ++k) {
    float ml = lx.d[k] * lx.d[k] + ly.d[k] * ly.d[k];
    float ma = (ax.d[k] * ax.d[k] + ay.d[k] * ay.d[k]) * chromaWeight * chromaWeight;
    float mb = (bx.d[k] * bx.d[k] + by.d[k] * by.d[k]) * chromaWeight * chromaWeight;
    if (ml >= ma && ml >= mb) {
      gx.d[k] = lx.d[k], gy.d[k] = ly.d[k], mag.d[k] = std::sqrt(ml);
    } else if (ma >= mb) {
      gx.d[k] = ax.d[k] * chromaWeight, gy.d[k] = ay.d[k] * chromaWeight, mag.d[k] = std::sqrt(ma);
    } else {
      gx.d[k] = bx.d[k] * chromaWeight, gy.d[k] = by.d[k] * chromaWeight, mag.d[k] = std::sqrt(mb);
    }
  }
}

static void morph(Mask& m, int r, bool isDilate) {
  if (r <= 0) return;
  const int w = m.w, h = m.h;
  std::vector<uint8_t> tmp(m.d.size());
  // horizontal pass with running count
  for (int y = 0; y < h; ++y) {
    const uint8_t* row = &m.d[size_t(y) * w];
    int count = 0;
    for (int x = -r; x < w + r; ++x) {
      int add = x + r, rem = x - r - 1;
      if (add < w && add >= 0) count += row[add] ? 1 : 0;
      if (rem >= 0 && rem < w) count -= row[rem] ? 1 : 0;
      if (x >= 0 && x < w) {
        int window = std::min(w - 1, x + r) - std::max(0, x - r) + 1;
        tmp[size_t(y) * w + x] = isDilate ? (count > 0) : (count == window);
      }
    }
  }
  for (int x = 0; x < w; ++x) {
    int count = 0;
    for (int y = -r; y < h + r; ++y) {
      int add = y + r, rem = y - r - 1;
      if (add < h && add >= 0) count += tmp[size_t(add) * w + x] ? 1 : 0;
      if (rem >= 0 && rem < h) count -= tmp[size_t(rem) * w + x] ? 1 : 0;
      if (y >= 0 && y < h) {
        int window = std::min(h - 1, y + r) - std::max(0, y - r) + 1;
        m.d[size_t(y) * w + x] = isDilate ? (count > 0) : (count == window);
      }
    }
  }
}

void dilate(Mask& m, int r) { morph(m, r, true); }
void erode(Mask& m, int r) { morph(m, r, false); }

float otsu(const Plane& p, const Mask* valid) {
  float lo = std::numeric_limits<float>::max(), hi = -lo;
  for (size_t k = 0; k < p.d.size(); ++k) {
    if (valid && !valid->d[k]) continue;
    lo = std::min(lo, p.d[k]);
    hi = std::max(hi, p.d[k]);
  }
  if (!(hi > lo)) return lo;
  const int N = 256;
  std::vector<double> hist(N, 0);
  double total = 0;
  for (size_t k = 0; k < p.d.size(); ++k) {
    if (valid && !valid->d[k]) continue;
    int b = std::min(N - 1, int((p.d[k] - lo) / (hi - lo) * N));
    hist[b] += 1, total += 1;
  }
  double sumAll = 0;
  for (int i = 0; i < N; ++i) sumAll += i * hist[i];
  double wB = 0, sumB = 0, best = -1;
  int bestT = N / 2;
  for (int t = 0; t < N; ++t) {
    wB += hist[t];
    if (wB == 0) continue;
    double wF = total - wB;
    if (wF == 0) break;
    sumB += t * hist[t];
    double mB = sumB / wB, mF = (sumAll - sumB) / wF;
    double between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) best = between, bestT = t;
  }
  return lo + (bestT + 0.5f) / N * (hi - lo);
}

float percentile(std::vector<float> v, float q) {
  if (v.empty()) return 0;
  size_t k = std::min(v.size() - 1, size_t(q * (v.size() - 1)));
  std::nth_element(v.begin(), v.begin() + k, v.end());
  return v[k];
}

std::vector<Component> connectedComponents(const Mask& m, std::vector<int>& labels) {
  const int w = m.w, h = m.h;
  labels.assign(size_t(w) * h, 0);
  std::vector<Component> comps;
  std::vector<int> stack;
  int next = 0;
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      size_t k = size_t(y) * w + x;
      if (!m.d[k] || labels[k]) continue;
      Component c;
      c.label = ++next;
      c.minX = c.maxX = x;
      c.minY = c.maxY = y;
      labels[k] = c.label;
      stack.push_back(int(k));
      while (!stack.empty()) {
        int idx = stack.back();
        stack.pop_back();
        int cx = idx % w, cy = idx / w;
        c.area++;
        c.minX = std::min(c.minX, cx), c.maxX = std::max(c.maxX, cx);
        c.minY = std::min(c.minY, cy), c.maxY = std::max(c.maxY, cy);
        if (cx == 0 || cy == 0 || cx == w - 1 || cy == h - 1) c.touchesBorder = true;
        const int nb[4][2] = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
        for (auto& n : nb) {
          int nx = cx + n[0], ny = cy + n[1];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          size_t nk = size_t(ny) * w + nx;
          if (m.d[nk] && !labels[nk]) {
            labels[nk] = c.label;
            stack.push_back(int(nk));
          }
        }
      }
      comps.push_back(c);
    }
  }
  return comps;
}

std::vector<Pt> convexHull(std::vector<Pt> pts) {
  std::sort(pts.begin(), pts.end(), [](Pt a, Pt b) { return a.x < b.x || (a.x == b.x && a.y < b.y); });
  pts.erase(std::unique(pts.begin(), pts.end(), [](Pt a, Pt b) { return a.x == b.x && a.y == b.y; }), pts.end());
  if (pts.size() < 3) return pts;
  std::vector<Pt> hull(2 * pts.size());
  size_t k = 0;
  for (size_t i = 0; i < pts.size(); ++i) {
    while (k >= 2 && cross(hull[k - 2], hull[k - 1], pts[i]) <= 0) k--;
    hull[k++] = pts[i];
  }
  for (size_t i = pts.size() - 1, t = k + 1; i > 0; --i) {
    while (k >= t && cross(hull[k - 2], hull[k - 1], pts[i - 1]) <= 0) k--;
    hull[k++] = pts[i - 1];
  }
  hull.resize(k - 1);
  return hull;  // counter-clockwise in math coords (clockwise on screen, y down)
}

float polygonArea(const Pt* p, int n) {
  double a = 0;
  for (int i = 0; i < n; ++i) {
    const Pt& u = p[i];
    const Pt& v = p[(i + 1) % n];
    a += double(u.x) * v.y - double(v.x) * u.y;
  }
  return float(std::fabs(a) * 0.5);
}

bool lineIntersect(Pt p1, Pt d1, Pt p2, Pt d2, Pt& out) {
  float den = d1.x * d2.y - d1.y * d2.x;
  if (std::fabs(den) < 1e-9f) return false;
  float t = ((p2.x - p1.x) * d2.y - (p2.y - p1.y) * d2.x) / den;
  out = {p1.x + d1.x * t, p1.y + d1.y * t};
  return true;
}

bool hullToQuad(const std::vector<Pt>& hullIn, Pt quad[4]) {
  std::vector<Pt> p = hullIn;
  if (p.size() < 4) return false;
  // Orientation sign so "outside" checks work for either winding.
  double signedArea = 0;
  for (size_t i = 0; i < p.size(); ++i) {
    const Pt& u = p[i];
    const Pt& v = p[(i + 1) % p.size()];
    signedArea += double(u.x) * v.y - double(v.x) * u.y;
  }
  const float orient = signedArea > 0 ? 1.f : -1.f;
  while (p.size() > 4) {
    const size_t n = p.size();
    float bestCost = std::numeric_limits<float>::max();
    size_t bestI = n;
    Pt bestX;
    for (size_t i = 0; i < n; ++i) {
      // Remove edge (p[i], p[i+1]) by extending edges (p[i-1],p[i]) and (p[i+1],p[i+2]).
      Pt a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n], d = p[(i + 2) % n];
      Pt X;
      if (!lineIntersect(a, {b.x - a.x, b.y - a.y}, d, {c.x - d.x, c.y - d.y}, X)) continue;
      // X must lie beyond b along a->b and beyond c along d->c (outside the polygon).
      float t1 = (X.x - a.x) * (b.x - a.x) + (X.y - a.y) * (b.y - a.y);
      float t2 = (X.x - d.x) * (c.x - d.x) + (X.y - d.y) * (c.y - d.y);
      if (t1 < 0 || t2 < 0) continue;
      float added = cross(b, X, c) * orient;
      if (added < -1e-3f) continue;
      added = std::fabs(added);
      if (added < bestCost) bestCost = added, bestI = i, bestX = X;
    }
    if (bestI == n) {
      // Fall back: drop the vertex with the smallest triangle (shrinks slightly).
      float best = std::numeric_limits<float>::max();
      size_t bi = 0;
      for (size_t i = 0; i < n; ++i) {
        float ar = std::fabs(cross(p[(i + n - 1) % n], p[i], p[(i + 1) % n]));
        if (ar < best) best = ar, bi = i;
      }
      p.erase(p.begin() + bi);
      continue;
    }
    size_t j = (bestI + 1) % n;
    p[bestI] = bestX;
    p.erase(p.begin() + j);
  }
  for (int i = 0; i < 4; ++i) quad[i] = p[i];
  orderQuad(quad);
  return polygonArea(quad, 4) > 1;
}

void orderQuad(Pt q[4]) {
  // Sort around centroid by angle, then rotate so the top-left (min x+y) is first.
  Pt c{0, 0};
  for (int i = 0; i < 4; ++i) c.x += q[i].x / 4, c.y += q[i].y / 4;
  std::sort(q, q + 4, [&](Pt a, Pt b) { return std::atan2(a.y - c.y, a.x - c.x) < std::atan2(b.y - c.y, b.x - c.x); });
  // atan2 ascending with y down = clockwise on screen.
  int tl = 0;
  float best = std::numeric_limits<float>::max();
  for (int i = 0; i < 4; ++i) {
    float s = q[i].x + q[i].y;
    if (s < best) best = s, tl = i;
  }
  Pt tmp[4];
  for (int i = 0; i < 4; ++i) tmp[i] = q[(tl + i) % 4];
  for (int i = 0; i < 4; ++i) q[i] = tmp[i];
}

static bool solve8(double A[8][9], double x[8]) {
  for (int c = 0; c < 8; ++c) {
    int piv = c;
    for (int r = c + 1; r < 8; ++r)
      if (std::fabs(A[r][c]) > std::fabs(A[piv][c])) piv = r;
    if (std::fabs(A[piv][c]) < 1e-12) return false;
    for (int k = 0; k < 9; ++k) std::swap(A[c][k], A[piv][k]);
    for (int r = 0; r < 8; ++r) {
      if (r == c) continue;
      double f = A[r][c] / A[c][c];
      for (int k = c; k < 9; ++k) A[r][k] -= f * A[c][k];
    }
  }
  for (int i = 0; i < 8; ++i) x[i] = A[i][8] / A[i][i];
  return true;
}

bool homographyFromQuad(const Pt src[4], const Pt dst[4], H3& h) {
  double A[8][9];
  for (int i = 0; i < 4; ++i) {
    double x = src[i].x, y = src[i].y, u = dst[i].x, v = dst[i].y;
    double r1[9] = {x, y, 1, 0, 0, 0, -u * x, -u * y, u};
    double r2[9] = {0, 0, 0, x, y, 1, -v * x, -v * y, v};
    for (int k = 0; k < 9; ++k) A[2 * i][k] = r1[k], A[2 * i + 1][k] = r2[k];
  }
  double sol[8];
  if (!solve8(A, sol)) return false;
  for (int i = 0; i < 8; ++i) h.m[i] = sol[i];
  h.m[8] = 1;
  return true;
}

H3 invert(const H3& h) {
  const double* m = h.m;
  double a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], hh = m[7], i = m[8];
  double A = e * i - f * hh, B = -(d * i - f * g), C = d * hh - e * g;
  double det = a * A + b * B + c * C;
  H3 r;
  if (std::fabs(det) < 1e-18) {
    for (int k = 0; k < 9; ++k) r.m[k] = (k % 4 == 0) ? 1 : 0;
    return r;
  }
  double inv = 1.0 / det;
  r.m[0] = A * inv;
  r.m[1] = -(b * i - c * hh) * inv;
  r.m[2] = (b * f - c * e) * inv;
  r.m[3] = B * inv;
  r.m[4] = (a * i - c * g) * inv;
  r.m[5] = -(a * f - c * d) * inv;
  r.m[6] = C * inv;
  r.m[7] = -(a * hh - b * g) * inv;
  r.m[8] = (a * e - b * d) * inv;
  return r;
}

Pt apply(const H3& h, Pt p) {
  const double* m = h.m;
  double w = m[6] * p.x + m[7] * p.y + m[8];
  if (std::fabs(w) < 1e-12) w = 1e-12;
  return {float((m[0] * p.x + m[1] * p.y + m[2]) / w), float((m[3] * p.x + m[4] * p.y + m[5]) / w)};
}

float polylineLength(const std::vector<Pt>& poly) {
  float L = 0;
  for (size_t i = 1; i < poly.size(); ++i) L += dist(poly[i - 1], poly[i]);
  return L;
}

std::vector<Pt> resample(const std::vector<Pt>& poly, int n) {
  std::vector<Pt> out;
  if (poly.empty() || n <= 0) return out;
  if (poly.size() == 1 || n == 1) return std::vector<Pt>(size_t(n), poly.front());
  std::vector<float> cum(poly.size(), 0);
  for (size_t i = 1; i < poly.size(); ++i) cum[i] = cum[i - 1] + dist(poly[i - 1], poly[i]);
  float total = cum.back();
  out.reserve(n);
  size_t seg = 1;
  for (int k = 0; k < n; ++k) {
    float t = total * k / (n - 1);
    while (seg < poly.size() - 1 && cum[seg] < t) seg++;
    float l0 = cum[seg - 1], l1 = cum[seg];
    float f = l1 > l0 ? (t - l0) / (l1 - l0) : 0;
    out.push_back(lerp(poly[seg - 1], poly[seg], std::min(1.f, std::max(0.f, f))));
  }
  out.front() = poly.front();
  out.back() = poly.back();
  return out;
}

}  // namespace detail
}  // namespace nexcv

// Document detection: candidate generation, scoring and curved-edge refinement.
//
// Stage 1 (analysis resolution, ~512px):
//   Several independent segmentations propose page regions:
//     - brightness (paper is usually lighter than its surroundings)
//     - distance from the background colours sampled around the frame border
//     - "paperness" (bright and unsaturated)
//     - regions enclosed by colour edges (works for white-on-white)
//   Each region's convex hull is reduced to a quadrilateral, and every
//   quadrilateral is scored by how well its four sides sit on real, consistent
//   colour edges. The winner is the page.
//
// Stage 2 (refinement resolution, ~1600px):
//   Each side is traced: we search along the side's normal for the strongest
//   edge with the same polarity, reject outliers, re-search narrowly around the
//   smoothed track, and keep the result as a polyline when the paper is
//   measurably curved. Corners are re-intersected from the edge tangents.
#include <algorithm>
#include <array>
#include <cstdio>
#include <cmath>
#include <limits>
#include <numeric>

#include "nexcv_internal.h"

namespace nexcv {

using namespace detail;

namespace {

struct Candidate {
  Pt q[4];
  float score = 0;
  float edge = 0;
  float area = 0;
};

// ---------------------------------------------------------------------------
// Region proposals

Mask thresholdMask(const Plane& p, float t, bool above) {
  Mask m(p.w, p.h);
  for (size_t k = 0; k < p.d.size(); ++k) m.d[k] = above ? (p.d[k] > t) : (p.d[k] < t);
  return m;
}

void cleanMask(Mask& m, int r) {
  // open (remove specks), then close (bridge text holes / small gaps)
  erode(m, r);
  dilate(m, r);
  dilate(m, r + 1);
  erode(m, r + 1);
}

// k-means on border samples -> distance-from-background plane.
Plane backgroundDistance(const Lab3& lab) {
  const int w = lab.L.w, h = lab.L.h;
  const int ring = std::max(2, int(std::min(w, h) * 0.035f));
  std::vector<std::array<float, 3>> samples;
  auto push = [&](int x, int y) {
    size_t k = size_t(y) * w + x;
    samples.push_back({lab.L.d[k], lab.A.d[k] * 1.5f, lab.B.d[k] * 1.5f});
  };
  for (int y = 0; y < h; y += 2)
    for (int x = 0; x < w; x += 2)
      if (x < ring || y < ring || x >= w - ring || y >= h - ring) push(x, y);
  const int K = 4;
  std::array<std::array<float, 3>, K> cent;
  for (int c = 0; c < K; ++c) cent[c] = samples[(samples.size() * (2 * c + 1)) / (2 * K)];
  std::vector<int> assign(samples.size(), 0);
  for (int it = 0; it < 8; ++it) {
    std::array<std::array<double, 4>, K> acc{};
    for (size_t i = 0; i < samples.size(); ++i) {
      float best = std::numeric_limits<float>::max();
      int bi = 0;
      for (int c = 0; c < K; ++c) {
        float d = 0;
        for (int j = 0; j < 3; ++j) d += (samples[i][j] - cent[c][j]) * (samples[i][j] - cent[c][j]);
        if (d < best) best = d, bi = c;
      }
      assign[i] = bi;
      for (int j = 0; j < 3; ++j) acc[bi][j] += samples[i][j];
      acc[bi][3] += 1;
    }
    for (int c = 0; c < K; ++c)
      if (acc[c][3] > 0)
        for (int j = 0; j < 3; ++j) cent[c][j] = float(acc[c][j] / acc[c][3]);
  }
  // Ignore tiny clusters: they are usually the page itself poking into the ring.
  std::array<int, K> counts{};
  for (int a : assign) counts[a]++;
  Plane d(w, h);
  for (size_t k = 0; k < d.d.size(); ++k) {
    float best = std::numeric_limits<float>::max();
    for (int c = 0; c < K; ++c) {
      if (counts[c] < int(samples.size() / 12)) continue;
      float dl = lab.L.d[k] - cent[c][0], da = lab.A.d[k] * 1.5f - cent[c][1], db = lab.B.d[k] * 1.5f - cent[c][2];
      best = std::min(best, dl * dl + da * da + db * db);
    }
    d.d[k] = std::sqrt(best);
  }
  return d;
}

// Canny-style edges (non-max suppression + hysteresis) on a colour gradient.
Mask cannyEdges(const Plane& gx, const Plane& gy, const Plane& mag, float lowQ, float highQ) {
  const int w = mag.w, h = mag.h;
  std::vector<float> sample;
  sample.reserve(mag.d.size() / 4);
  for (size_t k = 0; k < mag.d.size(); k += 4) sample.push_back(mag.d[k]);
  float hi = std::max(30.f, percentile(sample, highQ));
  float lo = std::max(12.f, percentile(sample, lowQ));
  Mask nms(w, h);
  for (int y = 1; y < h - 1; ++y) {
    for (int x = 1; x < w - 1; ++x) {
      float m = mag.at(x, y);
      if (m < lo) continue;
      float ax = std::fabs(gx.at(x, y)), ay = std::fabs(gy.at(x, y));
      float a, b;
      if (ax > 2.414f * ay) {
        a = mag.at(x - 1, y), b = mag.at(x + 1, y);
      } else if (ay > 2.414f * ax) {
        a = mag.at(x, y - 1), b = mag.at(x, y + 1);
      } else if ((gx.at(x, y) > 0) == (gy.at(x, y) > 0)) {
        a = mag.at(x - 1, y - 1), b = mag.at(x + 1, y + 1);
      } else {
        a = mag.at(x + 1, y - 1), b = mag.at(x - 1, y + 1);
      }
      if (m >= a && m >= b) nms.at(x, y) = m >= hi ? 2 : 1;
    }
  }
  Mask out(w, h);
  std::vector<int> stack;
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x)
      if (nms.at(x, y) == 2 && !out.at(x, y)) {
        out.at(x, y) = 1;
        stack.push_back(y * w + x);
        while (!stack.empty()) {
          int i = stack.back();
          stack.pop_back();
          int cx = i % w, cy = i / w;
          for (int dy = -1; dy <= 1; ++dy)
            for (int dx = -1; dx <= 1; ++dx) {
              int nx = cx + dx, ny = cy + dy;
              if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
              if (nms.at(nx, ny) && !out.at(nx, ny)) {
                out.at(nx, ny) = 1;
                stack.push_back(ny * w + nx);
              }
            }
        }
      }
  return out;
}

// Pixels not reachable from the frame border without crossing an edge.
Mask enclosedByEdges(const Mask& edges, int gapClose) {
  Mask barrier = edges;
  dilate(barrier, gapClose);
  const int w = edges.w, h = edges.h;
  Mask reach(w, h);
  std::vector<int> stack;
  auto seed = [&](int x, int y) {
    if (!barrier.at(x, y) && !reach.at(x, y)) reach.at(x, y) = 1, stack.push_back(y * w + x);
  };
  for (int x = 0; x < w; ++x) seed(x, 0), seed(x, h - 1);
  for (int y = 0; y < h; ++y) seed(0, y), seed(w - 1, y);
  while (!stack.empty()) {
    int i = stack.back();
    stack.pop_back();
    int cx = i % w, cy = i / w;
    const int nb[4][2] = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
    for (auto& n : nb) {
      int nx = cx + n[0], ny = cy + n[1];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      if (!barrier.at(nx, ny) && !reach.at(nx, ny)) reach.at(nx, ny) = 1, stack.push_back(ny * w + nx);
    }
  }
  // Exclude the barrier itself so shapes that merely share an edge with the
  // page (overlapping clutter) become separate components.
  Mask m(w, h);
  for (size_t k = 0; k < m.d.size(); ++k) m.d[k] = !reach.d[k] && !barrier.d[k];
  return m;
}

void quadsFromMask(const Mask& m, std::vector<Candidate>& out, int dilateBack = 0) {
  std::vector<int> labels;
  auto comps = connectedComponents(m, labels);
  const int w = m.w, h = m.h;
  const float total = float(w) * h;
  for (const auto& c : comps) {
    if (c.area < total * 0.04f || c.area > total * 0.985f) continue;
    std::vector<Pt> boundary;
    for (int y = c.minY; y <= c.maxY; ++y)
      for (int x = c.minX; x <= c.maxX; ++x) {
        size_t k = size_t(y) * w + x;
        if (labels[k] != c.label) continue;
        bool edge = x == 0 || y == 0 || x == w - 1 || y == h - 1 || labels[k - 1] != c.label ||
                    labels[k + 1] != c.label || labels[k - w] != c.label || labels[k + w] != c.label;
        if (edge) boundary.push_back({x + 0.5f, y + 0.5f});
      }
    auto hull = convexHull(boundary);
    if (hull.size() < 4) continue;
    Candidate cand;
    if (!hullToQuad(hull, cand.q)) continue;
#ifdef NEXCV_DEBUG
    fprintf(stderr, "  comp area=%.3f border=%d hull=%zu q=(%.0f,%.0f)(%.0f,%.0f)(%.0f,%.0f)(%.0f,%.0f)\n", c.area / total,
            int(c.touchesBorder), hull.size(), cand.q[0].x, cand.q[0].y, cand.q[1].x, cand.q[1].y, cand.q[2].x, cand.q[2].y,
            cand.q[3].x, cand.q[3].y);
#endif
    if (dilateBack) {
      Pt c0{0, 0};
      for (auto& p : cand.q) c0.x += p.x / 4, c0.y += p.y / 4;
      for (auto& p : cand.q) {
        float d = dist(p, c0);
        if (d > 1) p = {p.x + (p.x - c0.x) / d * dilateBack, p.y + (p.y - c0.y) / d * dilateBack};
      }
    }
    out.push_back(cand);
  }
}

// ---------------------------------------------------------------------------
// Scoring

struct EdgeProbe {
  float hitRatio = 0;
  float strength = 0;
  int polarity = 0;
};

// Probe one side a->b of a quad whose centre is c.
EdgeProbe probeEdge(const Plane& gx, const Plane& gy, Pt a, Pt b, Pt c, float radius, float thr) {
  const int M = 36;
  Pt d{b.x - a.x, b.y - a.y};
  float len = std::hypot(d.x, d.y);
  EdgeProbe r;
  if (len < 4) return r;
  d.x /= len, d.y /= len;
  Pt n{-d.y, d.x};
  Pt mid = lerp(a, b, 0.5f);
  if ((c.x - mid.x) * n.x + (c.y - mid.y) * n.y > 0) n = {-n.x, -n.y};  // outward
  int pos = 0, neg = 0;
  float sumStrength = 0;
  std::vector<float> bestPos(M), bestNeg(M);
  for (int i = 0; i < M; ++i) {
    float t = 0.06f + 0.88f * (i + 0.5f) / M;
    Pt p = lerp(a, b, t);
    float bp = 0, bn = 0;
    for (float s = -radius; s <= radius; s += 1.f) {
      float x = p.x + n.x * s, y = p.y + n.y * s;
      float g = gx.bilinear(x, y) * n.x + gy.bilinear(x, y) * n.y;
      bp = std::max(bp, g);
      bn = std::max(bn, -g);
    }
    bestPos[i] = bp, bestNeg[i] = bn;
  }
  for (int i = 0; i < M; ++i) pos += bestPos[i] > thr, neg += bestNeg[i] > thr;
  // The page edge has one consistent polarity along its length.
  const auto& best = pos >= neg ? bestPos : bestNeg;
  r.polarity = pos >= neg ? 1 : -1;
  int hits = std::max(pos, neg);
  for (int i = 0; i < M; ++i) sumStrength += std::min(best[i], thr * 3);
  r.hitRatio = float(hits) / M;
  r.strength = sumStrength / (M * thr * 3);
  return r;
}

void scoreCandidate(Candidate& cand, const Plane& gx, const Plane& gy, float thr, int w, int h) {
  Pt* q = cand.q;
  // Shape sanity: convex, sensible angles, not a sliver.
  for (int i = 0; i < 4; ++i) {
    Pt a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
    float v1x = a.x - b.x, v1y = a.y - b.y, v2x = c.x - b.x, v2y = c.y - b.y;
    float cosang = (v1x * v2x + v1y * v2y) / (std::hypot(v1x, v1y) * std::hypot(v2x, v2y) + 1e-6f);
    float ang = std::acos(std::max(-1.f, std::min(1.f, cosang))) * 57.2958f;
    if (ang < 30 || ang > 150) {
      cand.score = 0;
      return;
    }
  }
  for (int i = 0; i < 4; ++i)
    if (cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4]) <= 0) {
      cand.score = 0;
      return;
    }
  float side[4];
  for (int i = 0; i < 4; ++i) side[i] = dist(q[i], q[(i + 1) % 4]);
  float minSide = *std::min_element(side, side + 4), maxSide = *std::max_element(side, side + 4);
  if (minSide < 0.1f * std::min(w, h) || minSide / maxSide < 0.15f) {
    cand.score = 0;
    return;
  }
  Pt c{0, 0};
  for (int i = 0; i < 4; ++i) c.x += q[i].x / 4, c.y += q[i].y / 4;
  float diag = std::hypot(float(w), float(h));
  float radius = std::max(2.f, diag * 0.012f);
  float sum = 0, mn = 1;
  for (int i = 0; i < 4; ++i) {
    EdgeProbe e = probeEdge(gx, gy, q[i], q[(i + 1) % 4], c, radius, thr);
    float s = 0.65f * e.hitRatio + 0.35f * e.strength;
    // A side lying on the frame border is weakly supported but plausible
    // (page cut off by the frame); give it partial credit.
    Pt m = lerp(q[i], q[(i + 1) % 4], 0.5f);
    if (m.x < 3 || m.y < 3 || m.x > w - 4 || m.y > h - 4) s = std::max(s, 0.35f);
    sum += s;
    mn = std::min(mn, s);
  }
  cand.edge = 0.5f * (sum / 4) + 0.5f * mn;
  cand.area = polygonArea(q, 4) / (float(w) * h);
  float areaTerm = std::min(1.f, std::sqrt(cand.area / 0.6f));
  cand.score = cand.edge * (0.55f + 0.45f * areaTerm);
}

float quadDistance(const Pt a[4], const Pt b[4]) {
  float m = 0;
  for (int i = 0; i < 4; ++i) m = std::max(m, dist(a[i], b[i]));
  return m;
}

// ---------------------------------------------------------------------------
// Edge tracing / refinement

struct Trace {
  std::vector<Pt> pts;     // traced points (sub-pixel), same order as edge
  std::vector<float> w;    // per-point confidence 0..1
  int polarity = 0;
  float scorePos = 0, scoreNeg = 0;  // DP totals for each polarity
};

// Robust 1D smoothing: running median then running mean, weighted.
std::vector<float> robustSmooth(const std::vector<float>& v, const std::vector<float>& w, int half) {
  const int n = int(v.size());
  std::vector<float> med(n), out(n);
  for (int i = 0; i < n; ++i) {
    std::vector<float> win;
    for (int j = std::max(0, i - half); j <= std::min(n - 1, i + half); ++j)
      if (w[j] > 0) win.push_back(v[j]);
    if (win.empty()) {
      med[i] = std::numeric_limits<float>::quiet_NaN();
      continue;
    }
    std::nth_element(win.begin(), win.begin() + win.size() / 2, win.end());
    med[i] = win[win.size() / 2];
  }
  // fill NaNs by linear interpolation
  int last = -1;
  for (int i = 0; i < n; ++i) {
    if (std::isnan(med[i])) continue;
    if (last < 0)
      for (int j = 0; j < i; ++j) med[j] = med[i];
    else
      for (int j = last + 1; j < i; ++j) med[j] = med[last] + (med[i] - med[last]) * (j - last) / float(i - last);
    last = i;
  }
  if (last < 0) return std::vector<float>(n, 0);
  for (int j = last + 1; j < n; ++j) med[j] = med[last];
  int h2 = std::max(1, half / 2);
  for (int i = 0; i < n; ++i) {
    float acc = 0, ws = 0;
    for (int j = std::max(0, i - h2); j <= std::min(n - 1, i + h2); ++j) acc += med[j], ws += 1;
    out[i] = acc / ws;
  }
  return out;
}

struct LineFit {
  Pt p, d;  // point and unit direction
  float rms = 0;
  bool ok = false;
};

LineFit fitLine(const std::vector<Pt>& pts, const std::vector<float>& w) {
  LineFit f;
  double sw = 0, sx = 0, sy = 0;
  for (size_t i = 0; i < pts.size(); ++i) sw += w[i], sx += w[i] * pts[i].x, sy += w[i] * pts[i].y;
  if (sw <= 1e-6) return f;
  double mx = sx / sw, my = sy / sw;
  double cxx = 0, cyy = 0, cxy = 0;
  for (size_t i = 0; i < pts.size(); ++i) {
    double dx = pts[i].x - mx, dy = pts[i].y - my;
    cxx += w[i] * dx * dx, cyy += w[i] * dy * dy, cxy += w[i] * dx * dy;
  }
  double ang = 0.5 * std::atan2(2 * cxy, cxx - cyy);
  f.p = {float(mx), float(my)};
  f.d = {float(std::cos(ang)), float(std::sin(ang))};
  double r = 0;
  for (size_t i = 0; i < pts.size(); ++i) {
    double dx = pts[i].x - mx, dy = pts[i].y - my;
    double e = -dx * f.d.y + dy * f.d.x;
    r += w[i] * e * e;
  }
  f.rms = float(std::sqrt(r / sw));
  f.ok = true;
  return f;
}

// Response table along the normals of chord a->b: K samples x M offsets.
struct Profile {
  int K = 0, M = 0;
  float step = 0.5f, sMin = 0;
  std::vector<float> v;  // signed directional gradient (outward normal)
  float at(int i, int k) const { return v[size_t(i) * M + k]; }
};

Profile sampleProfile(const Plane& gx, const Plane& gy, Pt a, Pt b, Pt n, int K, float t0, float t1, float sMin,
                      float sMax) {
  Profile p;
  p.K = K;
  p.sMin = sMin;
  p.step = (sMax - sMin) > 80 ? 1.f : 0.5f;
  p.M = int((sMax - sMin) / p.step) + 1;
  p.v.resize(size_t(K) * p.M);
  for (int i = 0; i < K; ++i) {
    float t = t0 + (t1 - t0) * i / (K - 1);
    Pt c = lerp(a, b, t);
    for (int k = 0; k < p.M; ++k) {
      float s = sMin + k * p.step;
      float x = c.x + n.x * s, y = c.y + n.y * s;
      p.v[size_t(i) * p.M + k] = gx.bilinear(x, y) * n.x + gy.bilinear(x, y) * n.y;
    }
  }
  return p;
}

// Globally optimal continuous track through the profile (Viterbi).
// Maximises sum(response) - lambda*|jump|, jumps limited to maxJump bins.
// Returns total score; fills offsets (px, sub-pixel) and per-sample response.
float dpTrack(const Profile& p, int polarity, float thr, float lambda, int maxJump, std::vector<float>& off,
              std::vector<float>& str) {
  const int K = p.K, M = p.M;
  std::vector<float> score(size_t(K) * M), resp(size_t(K) * M);
  std::vector<int> back(size_t(K) * M);
  for (size_t q = 0; q < resp.size(); ++q) {
    float r = p.v[q] * polarity;
    // compress (not clip) so one very strong edge can't buy a big detour but
    // the true peak still beats its blurred shoulders
    resp[q] = r > 0 ? std::min(3.f, std::sqrt(r / thr)) : r / thr;
  }
  for (int k = 0; k < M; ++k) score[k] = resp[k];
  for (int i = 1; i < K; ++i) {
    for (int k = 0; k < M; ++k) {
      float best = -1e30f;
      int bk = k;
      for (int d = -maxJump; d <= maxJump; ++d) {
        int kk = k + d;
        if (kk < 0 || kk >= M) continue;
        float s = score[size_t(i - 1) * M + kk] - lambda * std::abs(d);
        if (s > best) best = s, bk = kk;
      }
      score[size_t(i) * M + k] = best + resp[size_t(i) * M + k];
      back[size_t(i) * M + k] = bk;
    }
  }
  int bk = 0;
  float total = -1e30f;
  for (int k = 0; k < M; ++k)
    if (score[size_t(K - 1) * M + k] > total) total = score[size_t(K - 1) * M + k], bk = k;
  std::vector<int> path(K);
  for (int i = K - 1; i >= 0; --i) {
    path[i] = bk;
    if (i > 0) bk = back[size_t(i) * M + bk];
  }
  off.assign(K, 0);
  str.assign(K, 0);
  for (int i = 0; i < K; ++i) {
    int k = path[i];
    // snap to the raw local peak near the path
    const int win = std::max(1, int(1.5f / p.step));
    for (int kk = std::max(0, path[i] - win); kk <= std::min(M - 1, path[i] + win); ++kk)
      if (p.at(i, kk) * polarity > p.at(i, k) * polarity) k = kk;
    float sub = 0;
    if (k > 0 && k < M - 1) {
      float l = p.at(i, k - 1) * polarity, c = p.at(i, k) * polarity, r = p.at(i, k + 1) * polarity;
      float den = l - 2 * c + r;
      if (den < -1e-6f) sub = std::max(-0.5f, std::min(0.5f, 0.5f * (l - r) / den));
    }
    off[i] = p.sMin + (k + sub) * p.step;
    str[i] = p.at(i, k) * polarity;
  }
  return total;
}

// Trace one side between corners a and b (refinement-resolution coords).
Trace traceEdge(const Plane& gx, const Plane& gy, Pt a, Pt b, Pt center, float diag, float thr, float radiusFrac,
                float outerFrac = -1, int forcePolarity = 0) {
  Trace tr;
  Pt d{b.x - a.x, b.y - a.y};
  float len = std::hypot(d.x, d.y);
  if (len < 8) return tr;
  d.x /= len, d.y /= len;
  Pt n{-d.y, d.x};
  Pt mid = lerp(a, b, 0.5f);
  if ((center.x - mid.x) * n.x + (center.y - mid.y) * n.y > 0) n = {-n.x, -n.y};

  const int K = std::max(24, std::min(120, int(len / 10)));
  const float t0 = 0.03f, t1 = 0.97f;
  const float radius = std::max(4.f, diag * radiusFrac);
  const float outer = outerFrac < 0 ? radius : std::max(4.f, diag * outerFrac);
  Profile prof = sampleProfile(gx, gy, a, b, n, K, t0, t1, -radius, outer);
  // Allow ~1 px of drift per 2px travelled along the edge, penalised.
  const float spacing = len * (t1 - t0) / (K - 1);
  const int maxJump = std::max(1, int(spacing * 1.5f / prof.step));
  const float lambda = 0.08f;
  std::vector<float> offP, strP, offN, strN;
  float sp = dpTrack(prof, 1, thr, lambda, maxJump, offP, strP);
  float sn = dpTrack(prof, -1, thr, lambda, maxJump, offN, strN);
  bool pos = forcePolarity ? forcePolarity > 0 : sp >= sn;
  tr.scorePos = sp, tr.scoreNeg = sn;
  tr.polarity = pos ? 1 : -1;
  const auto& off = pos ? offP : offN;
  const auto& str = pos ? strP : strN;
  tr.pts.resize(K);
  tr.w.resize(K);
  for (int i = 0; i < K; ++i) {
    tr.w[i] = str[i] > thr * 0.6f ? std::min(1.f, str[i] / (thr * 1.5f)) : 0.f;
  }
  // Light smoothing of the path where supported (pixel noise), keep curvature.
  std::vector<float> binary(K);
  for (int i = 0; i < K; ++i) binary[i] = tr.w[i] > 0;
  auto sm = robustSmooth(off, binary, 2);
  for (int i = 0; i < K; ++i) {
    float t = t0 + (t1 - t0) * i / (K - 1);
    Pt p = lerp(a, b, t);
    tr.pts[i] = {p.x + n.x * sm[i], p.y + n.y * sm[i]};
  }
  return tr;
}

// End-tangent line of a trace (first or last `frac` of points).
LineFit endTangent(const Trace& t, bool atStart, float frac) {
  int K = int(t.pts.size());
  int m = std::max(4, int(K * frac));
  std::vector<Pt> p;
  std::vector<float> w;
  for (int i = 0; i < m; ++i) {
    int k = atStart ? i : K - 1 - i;
    p.push_back(t.pts[k]);
    w.push_back(t.w[k]);
  }
  return fitLine(p, w);
}

float coverage(const Trace& t) {
  if (t.w.empty()) return 0;
  int c = 0;
  for (float v : t.w) c += v > 0;
  return float(c) / t.w.size();
}

// Move an approximate quad's sides onto the strongest continuous edges in a
// band [-inner, +outer] (fractions of the diagonal) and re-intersect corners.
bool snapQuad(const Plane& gx, const Plane& gy, const Pt in[4], float diag, float thr, float innerFrac,
              float outerFrac, Pt out[4]) {
  Pt ctr{0, 0};
  for (int i = 0; i < 4; ++i) ctr.x += in[i].x / 4, ctr.y += in[i].y / 4;
  Trace tr[4];
  for (int e = 0; e < 4; ++e) {
    tr[e] = traceEdge(gx, gy, in[e], in[(e + 1) % 4], ctr, diag, thr, innerFrac, outerFrac);
    if (coverage(tr[e]) < 0.4f) return false;
  }
  for (int i = 0; i < 4; ++i) {
    LineFit a = endTangent(tr[(i + 3) % 4], false, 0.3f), b = endTangent(tr[i], true, 0.3f);
    if (!a.ok || !b.ok) return false;
    Pt X;
    if (!lineIntersect(a.p, a.d, b.p, b.d, X)) return false;
    if (dist(X, in[i]) > (outerFrac + 0.05f) * diag) return false;
    out[i] = X;
  }
  orderQuad(out);
  return polygonArea(out, 4) > 1;
}

}  // namespace

// ---------------------------------------------------------------------------

Boundary boundaryFromCorners(const Pt c[4]) {
  Boundary b;
  b.found = true;
  b.confidence = 1;
  for (int i = 0; i < 4; ++i) b.corners[i] = c[i];
  b.top = {c[0], c[1]};
  b.right = {c[1], c[2]};
  b.bottom = {c[3], c[2]};
  b.left = {c[0], c[3]};
  b.curved = false;
  return b;
}

// Build the boundary from 4 traces at refinement scale, mapping back by `inv`.
static Boundary assemble(const Trace tr[4], const Pt cornersIn[4], float diag, float inv, bool moveCorners) {
  Pt c[4];
  for (int i = 0; i < 4; ++i) c[i] = cornersIn[i];
  if (moveCorners) {
    // corner i joins edge (i-1) end and edge i start (edges in clockwise order)
    for (int i = 0; i < 4; ++i) {
      const Trace& prev = tr[(i + 3) % 4];
      const Trace& next = tr[i];
      if (coverage(prev) < 0.3f || coverage(next) < 0.3f) continue;
      LineFit a = endTangent(prev, false, 0.25f), b = endTangent(next, true, 0.25f);
      if (!a.ok || !b.ok) continue;
      Pt X;
      if (!lineIntersect(a.p, a.d, b.p, b.d, X)) continue;
      if (dist(X, c[i]) < diag * 0.03f) c[i] = X;
    }
  }
  Boundary out;
  out.found = true;
  bool curved = false;
  std::vector<Pt> edges[4];
  for (int e = 0; e < 4; ++e) {
    Pt a = c[e], b = c[(e + 1) % 4];
    const Trace& t = tr[e];
    std::vector<Pt> poly;
    poly.push_back(a);
    float cov = coverage(t);
    if (cov >= 0.5f) {
      // deviation of trace from chord, to decide straight vs curved
      Pt d{b.x - a.x, b.y - a.y};
      float len = std::hypot(d.x, d.y);
      d.x /= len, d.y /= len;
      float maxDev = 0;
      std::vector<float> dev(t.pts.size());
      for (size_t i = 0; i < t.pts.size(); ++i) {
        dev[i] = -(t.pts[i].x - a.x) * d.y + (t.pts[i].y - a.y) * d.x;
        if (t.w[i] > 0) maxDev = std::max(maxDev, std::fabs(dev[i]));
      }
      if (maxDev > std::max(1.5f, diag * 0.0025f)) {
        curved = true;
        // Blend the trace into the exact corners at both ends.
        const int K = int(t.pts.size());
        for (int i = 0; i < K; ++i) {
          float tt = float(i) / (K - 1);
          float fade = std::min(1.f, std::min(tt, 1 - tt) / 0.06f);
          Pt onChord{a.x + d.x * ((t.pts[i].x - a.x) * d.x + (t.pts[i].y - a.y) * d.y),
                     a.y + d.y * ((t.pts[i].x - a.x) * d.x + (t.pts[i].y - a.y) * d.y)};
          // re-project along the chord to the corrected corners
          float along = (t.pts[i].x - a.x) * d.x + (t.pts[i].y - a.y) * d.y;
          if (along <= 0 || along >= len) continue;
          Pt q{onChord.x - d.y * dev[i] * fade, onChord.y + d.x * dev[i] * fade};
          poly.push_back(q);
        }
      }
    }
    poly.push_back(b);
    edges[e] = std::move(poly);
  }
  auto scale = [&](std::vector<Pt> v) {
    for (auto& p : v) p = {p.x * inv, p.y * inv};
    return v;
  };
  for (int i = 0; i < 4; ++i) out.corners[i] = {c[i].x * inv, c[i].y * inv};
  out.top = scale(edges[0]);
  out.right = scale(edges[1]);
  std::vector<Pt> bottom = scale(edges[2]);
  std::reverse(bottom.begin(), bottom.end());  // BL -> BR
  out.bottom = bottom;
  std::vector<Pt> left = scale(edges[3]);
  std::reverse(left.begin(), left.end());  // TL -> BL
  out.left = left;
  out.curved = curved;
  return out;
}

static Boundary refineAtScale(const ImageView& img, const Pt corners[4], int refineSize, bool moveCorners,
                              float* edgeCoverage) {
  Lab3 lab;
  float s = loadScaled(img, refineSize, lab);
  gaussianBlur(lab.L, 1.0f);
  gaussianBlur(lab.A, 1.4f);
  gaussianBlur(lab.B, 1.4f);
  Plane gx, gy, mag;
  colorGradient(lab, gx, gy, mag, 1.5f);
  std::vector<float> sample;
  for (size_t k = 0; k < mag.d.size(); k += 7) sample.push_back(mag.d[k]);
  float thr = std::max(18.f, percentile(sample, 0.80f) * 0.8f);
  const float diag = std::hypot(float(lab.L.w), float(lab.L.h));
  Pt c[4];
  for (int i = 0; i < 4; ++i) c[i] = {corners[i].x * s, corners[i].y * s};
  Pt center{0, 0};
  for (auto& p : c) center.x += p.x / 4, center.y += p.y / 4;
  Trace tr[4];
  float cov = 0;
  // Paper vs. surroundings has one contrast sign all the way round; content
  // edges inside the page (text blocks, tables) have the opposite sign on at
  // least one side. Pick the polarity that explains all four sides best.
  float sp = 0, sn = 0;
  for (int e = 0; e < 4; ++e) {
    tr[e] = traceEdge(gx, gy, c[e], c[(e + 1) % 4], center, diag, thr, 0.035f);
    sp += tr[e].scorePos, sn += tr[e].scoreNeg;
  }
  const int pol = sp >= sn ? 1 : -1;
  for (int e = 0; e < 4; ++e) {
    if (tr[e].polarity != pol) {
      Trace forced = traceEdge(gx, gy, c[e], c[(e + 1) % 4], center, diag, thr, 0.035f, -1, pol);
      // keep the per-side choice only if the global polarity finds nothing there
      if (coverage(forced) >= 0.4f) tr[e] = forced;
    }
    cov += coverage(tr[e]) / 4;
  }
  if (edgeCoverage) *edgeCoverage = cov;
  // Second round: re-trace with corrected corners so the ends are accurate.
  Boundary first = assemble(tr, c, diag, 1.f, moveCorners);
  if (moveCorners) {
    Pt c2[4];
    for (int i = 0; i < 4; ++i) c2[i] = first.corners[i];
    for (int e = 0; e < 4; ++e) {
      Trace t = traceEdge(gx, gy, c2[e], c2[(e + 1) % 4], center, diag, thr, 0.02f, -1, tr[e].polarity);
      tr[e] = t;
    }
    return assemble(tr, c2, diag, 1.f / s, true);
  }
  return assemble(tr, c, diag, 1.f / s, false);
}

Boundary refine(const ImageView& img, const Pt corners[4], int refineSize) {
  Boundary b = refineAtScale(img, corners, refineSize, false, nullptr);
  b.confidence = 1;
  return b;
}

Boundary detect(const ImageView& img, const DetectOptions& opt) {
  Boundary result;
  if (!img.data || img.width < 16 || img.height < 16) return result;
  Lab3 lab;
  const float s = loadScaled(img, opt.processingSize, lab);
  const int w = lab.L.w, h = lab.L.h;
  // Live preview: fewer proposals; the capture path runs the full set.
  const bool fast = !opt.refineEdges;

  Lab3 blurred = lab;
  gaussianBlur(blurred.L, 1.2f);
  gaussianBlur(blurred.A, 1.6f);
  gaussianBlur(blurred.B, 1.6f);
  Plane gx, gy, mag;
  colorGradient(blurred, gx, gy, mag, 1.5f);
  std::vector<float> sample;
  for (size_t k = 0; k < mag.d.size(); k += 3) sample.push_back(mag.d[k]);
  const float thr = std::max(16.f, percentile(sample, 0.85f) * 0.9f);

  // Smoother planes for region proposals (suppress text texture).
  Lab3 smooth = lab;
  float ss = std::max(1.5f, std::min(w, h) / 160.f);
  gaussianBlur(smooth.L, ss);
  gaussianBlur(smooth.A, ss);
  gaussianBlur(smooth.B, ss);

  std::vector<Candidate> cands;
  const int r = std::max(1, std::min(w, h) / 120);

  // Threshold a plane at its Otsu level and at the Otsu levels inside each
  // class, so a big shadow or a second object can't swallow the split.
  auto propose = [&](const Plane& p, float minT) {
    float t1 = otsu(p);
    Mask lo(w, h), hi(w, h);
    for (size_t k = 0; k < p.d.size(); ++k) (p.d[k] > t1 ? hi : lo).d[k] = 1;
    float ts[3] = {t1, otsu(p, &hi), otsu(p, &lo)};
    const int levels = fast ? 2 : 3;
    for (int li = 0; li < levels; ++li) {
      float t = ts[li];
      if (t < minT) continue;
      Mask m = thresholdMask(p, t, true);
      cleanMask(m, r);
      quadsFromMask(m, cands);
    }
  };
  propose(smooth.L, -1e9f);  // brightness: paper is usually lighter
  {
    Plane p(w, h);  // paperness: bright and unsaturated
    for (size_t k = 0; k < p.d.size(); ++k)
      p.d[k] = smooth.L.d[k] - 1.2f * std::hypot(smooth.A.d[k], smooth.B.d[k]);
    propose(p, -1e9f);
  }
  propose(backgroundDistance(smooth), 12.f);  // unlike the border colours
  // edge-enclosed regions (the only cue for white paper on a white desk)
  const float qs[3][3] = {{0.65f, 0.80f, 1}, {0.75f, 0.90f, 1}, {0.55f, 0.75f, 3}};
  for (int qi = 0; qi < (fast ? 1 : 3); ++qi) {
    const float* q = qs[qi];
    Mask e = cannyEdges(gx, gy, mag, q[0], q[1]);
    int gap = int(q[2]);
    Mask m = enclosedByEdges(e, gap);
    erode(m, 1);
    dilate(m, 1);
    quadsFromMask(m, cands, gap + 1);
  }

  const float diagA = std::hypot(float(w), float(h));
  if (!fast) {  // content: pages carry text/graphics, desks are smooth. The text block
     // sits inside the page, so snap outward to the paper's edges.
    Plane e = mag;
    gaussianBlur(e, std::max(2.f, std::min(w, h) / 60.f));
    Mask m = thresholdMask(e, otsu(e), true);
    dilate(m, std::max(2, std::min(w, h) / 40));
    erode(m, std::max(1, std::min(w, h) / 80));
    std::vector<Candidate> content;
    quadsFromMask(m, content);
    for (auto& c : content) {
      Candidate s1, s2;
      if (!snapQuad(gx, gy, c.q, diagA, thr, 0.03f, 0.10f, s1.q)) continue;
      cands.push_back(s1);
      if (snapQuad(gx, gy, s1.q, diagA, thr, 0.015f, 0.015f, s2.q)) cands.push_back(s2);
    }
  }
  // Tracking prior: last frame's page, scaled to this analysis image and
  // snapped onto this frame's edges with a narrow band.
  Pt priorQ[4];
  bool havePrior = false;
  if (opt.hasPrior) {
    for (int i = 0; i < 4; ++i) priorQ[i] = {opt.prior[i].x * s, opt.prior[i].y * s};
    orderQuad(priorQ);
    havePrior = polygonArea(priorQ, 4) > float(w) * h * 0.02f;
    if (havePrior) {
      Candidate raw;
      for (int i = 0; i < 4; ++i) raw.q[i] = priorQ[i];
      cands.push_back(raw);
      Candidate snapped;
      if (snapQuad(gx, gy, priorQ, diagA, thr, 0.025f, 0.025f, snapped.q)) {
        cands.push_back(snapped);
        Candidate fine;
        if (snapQuad(gx, gy, snapped.q, diagA, thr, 0.008f, 0.008f, fine.q)) cands.push_back(fine);
      }
    }
  }
  for (auto& c : cands) scoreCandidate(c, gx, gy, thr, w, h);
  // Open books with differently lit pages (and pages with a strong crease)
  // split into two regions; propose the union of neighbours sharing a side.
  {
    std::vector<Candidate> top;
    for (auto& c : cands)
      if (c.score > 0.12f) top.push_back(c);
    std::sort(top.begin(), top.end(), [](const Candidate& a, const Candidate& b) { return a.score > b.score; });
    if (top.size() > 10) top.resize(10);
    const float near = diagA * 0.04f;
    for (size_t i = 0; i < top.size(); ++i)
      for (size_t j = i + 1; j < top.size(); ++j) {
        int shared = 0;
        for (auto& p : top[i].q)
          for (auto& q : top[j].q) shared += dist(p, q) < near;
        if (shared < 2 || shared > 3) continue;  // 4 = same quad
        std::vector<Pt> pts(top[i].q, top[i].q + 4);
        pts.insert(pts.end(), top[j].q, top[j].q + 4);
        Candidate m;
        if (!hullToQuad(convexHull(pts), m.q)) continue;
        scoreCandidate(m, gx, gy, thr, w, h);
        cands.push_back(m);
        Candidate sn;
        if (snapQuad(gx, gy, m.q, diagA, thr, 0.04f, 0.04f, sn.q)) {
          scoreCandidate(sn, gx, gy, thr, w, h);
          cands.push_back(sn);
        }
      }
  }
  // Final ranking: re-score the strongest candidates with the continuity
  // tracer, which follows curved sides (book spines, curls) that the
  // straight-line probe under-rates.
  std::sort(cands.begin(), cands.end(), [](const Candidate& a, const Candidate& b) { return a.score > b.score; });
  {  // drop near-duplicates so the expensive re-scoring sees distinct hypotheses
    std::vector<Candidate> uniq;
    for (auto& c : cands) {
      if (c.score <= 0) continue;
      bool dup = false;
      for (auto& u : uniq)
        if (quadDistance(u.q, c.q) < diagA * 0.02f) {
          dup = true;
          break;
        }
      if (!dup) uniq.push_back(c);
    }
    cands.swap(uniq);
  }
  {
    const float diag = std::hypot(float(w), float(h));
    const size_t n = std::min<size_t>(cands.size(), 8);
    for (size_t i = 0; i < n; ++i) {
      Candidate& c = cands[i];
      if (c.score <= 0.15f) continue;
      Pt ctr{0, 0};
      for (auto& p : c.q) ctr.x += p.x / 4, ctr.y += p.y / 4;
      float sum = 0, mn = 1;
      for (int e = 0; e < 4; ++e) {
        Pt a = c.q[e], b = c.q[(e + 1) % 4];
        Trace t = traceEdge(gx, gy, a, b, ctr, diag, thr, 0.03f);
        float cov = coverage(t);
        Pt m = lerp(a, b, 0.5f);
        if (m.x < 3 || m.y < 3 || m.x > w - 4 || m.y > h - 4) cov = std::max(cov, 0.35f);
        sum += cov, mn = std::min(mn, cov);
      }
      float dpEdge = 0.5f * (sum / 4) + 0.5f * mn;
#ifdef NEXCV_DEBUG
      fprintf(stderr, "rescore%d old=%.3f edge=%.3f dp=%.3f (mean %.3f min %.3f) area=%.3f\n", opt.processingSize, c.score,
              c.edge, dpEdge, sum / 4, mn, c.area);
#endif
      c.edge = 0.3f * c.edge + 0.7f * dpEdge;
      float areaTerm = std::min(1.f, std::sqrt(c.area / 0.6f));
      c.score = c.edge * (0.5f + 0.5f * areaTerm);
    }
  }
  // Hysteresis: a candidate that agrees with the tracked page wins ties.
  if (havePrior)
    for (auto& c : cands)
    {
      // Graded: the closer to the tracked page, the bigger the bonus, so of
      // two near-identical readings the one that keeps the outline still wins.
      float d = quadDistance(c.q, priorQ) / (diagA * 0.035f);
      if (d < 1) c.score *= 1.f + 0.18f * (1 - d);
    }
  Candidate best;
  for (auto& c : cands)
    if (c.score > best.score) best = c;
#ifdef NEXCV_DEBUG
  for (auto& c : cands)
    fprintf(stderr, "cand%d score=%.3f edge=%.3f area=%.3f q=(%.0f,%.0f)(%.0f,%.0f)(%.0f,%.0f)(%.0f,%.0f)\n", opt.processingSize, c.score, c.edge,
            c.area, c.q[0].x / s, c.q[0].y / s, c.q[1].x / s, c.q[1].y / s, c.q[2].x / s, c.q[2].y / s, c.q[3].x / s,
            c.q[3].y / s);
#endif
  if (best.score < 0.28f) return result;

  // Polish corners at analysis scale using edge traces (cheap, improves live overlay).
  Pt corners[4];
  for (int i = 0; i < 4; ++i) corners[i] = {best.q[i].x / s, best.q[i].y / s};

  if (opt.refineEdges) {
    float cov = 0;
    Boundary b = refineAtScale(img, corners, opt.refineSize, true, &cov);
    b.confidence = std::min(1.f, best.score * (0.6f + 0.4f * cov));
    return b;
  }
  result = boundaryFromCorners(corners);
  result.confidence = std::min(1.f, best.score);
  return result;
}

}  // namespace nexcv

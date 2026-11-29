// Page flattening.
//
// 1. The four corners of a sheet bent along one axis (curl, fold, open book)
//    are coplanar. With the camera focal length we recover that plane's pose
//    from the corner homography, which also gives the true aspect ratio
//    (Zhang's whiteboard method, done via the pose).
// 2. We rectify the boundary curves into that plane ("rect space"). A virtual
//    camera looking straight down at the plane sees a surface column lifted by
//    z scaled about the foot point by Z0/(Z0-z). So the visible height of
//    each column (top curve to bottom curve) tells us its depth, and its true
//    position on the plane. Integrating the 3D arc length of that profile
//    gives the paper's real width and how to re-space columns so text near a
//    book spine is un-squashed. The same is done for rows.
// 3. A Coons patch between the four rectified boundary curves gives the
//    sampling point for every output pixel. Because a ruling line at constant
//    depth is only scaled in the virtual view, linear interpolation along it
//    is exact.
// 4. Everything maps back to the photo through the inverse homography.
#include <algorithm>
#include <cmath>

#include "nexcv_internal.h"

namespace nexcv {

using namespace detail;

namespace {

struct Vec3 {
  double x, y, z;
};
Vec3 crossv(Vec3 a, Vec3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
double dot(Vec3 a, Vec3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
double norm(Vec3 a) { return std::sqrt(dot(a, a)); }

// Piecewise-linear function y(x) from points (sorted by x); clamps at ends.
struct Fn {
  std::vector<float> xs, ys;
  float operator()(float x) const {
    if (xs.empty()) return 0;
    if (x <= xs.front()) return ys.front();
    if (x >= xs.back()) return ys.back();
    size_t i = std::upper_bound(xs.begin(), xs.end(), x) - xs.begin();
    float x0 = xs[i - 1], x1 = xs[i];
    float t = x1 > x0 ? (x - x0) / (x1 - x0) : 0;
    return ys[i - 1] + (ys[i] - ys[i - 1]) * t;
  }
};

Fn makeFn(const std::vector<Pt>& pts, bool xIsKey) {
  std::vector<std::pair<float, float>> v;
  for (auto& p : pts) v.push_back(xIsKey ? std::make_pair(p.x, p.y) : std::make_pair(p.y, p.x));
  std::sort(v.begin(), v.end());
  Fn f;
  for (auto& kv : v) {
    if (!f.xs.empty() && kv.first <= f.xs.back() + 1e-6f) continue;  // keep strictly increasing
    f.xs.push_back(kv.first);
    f.ys.push_back(kv.second);
  }
  return f;
}

// Inverse of a monotonic cumulative table: given target fraction, find x.
float invertCumulative(const std::vector<float>& xs, const std::vector<float>& cum, float target) {
  if (target <= cum.front()) return xs.front();
  if (target >= cum.back()) return xs.back();
  size_t i = std::lower_bound(cum.begin(), cum.end(), target) - cum.begin();
  float c0 = cum[i - 1], c1 = cum[i];
  float t = c1 > c0 ? (target - c0) / (c1 - c0) : 0;
  return xs[i - 1] + (xs[i] - xs[i - 1]) * t;
}

struct Pose {
  bool ok = false;
  Pt foot;     // camera centre projected onto the page plane (rect coords)
  double Z0 = 0;  // camera height above the plane (rect units)
  double aspect = 1;
};

// Rect space here is the unit square scaled to (aspect x 1). We need the pose
// for a guessed aspect; then refine the aspect from the pose (orthonormality).
Pose estimatePose(const Pt img[4], int W, int H, double f) {
  Pose pose;
  const double cx = W * 0.5, cy = H * 0.5;
  // Homography from unit square to image.
  Pt unit[4] = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};
  H3 Hs;
  if (!homographyFromQuad(unit, img, Hs)) return pose;
  // M = K^-1 Hs; columns h1, h2 (square axes), h3 (origin).
  auto kinv = [&](double x, double y, double w) { return Vec3{(x - cx * w) / f, (y - cy * w) / f, w}; };
  const double* m = Hs.m;
  Vec3 h1 = kinv(m[0], m[3], m[6]);
  Vec3 h2 = kinv(m[1], m[4], m[7]);
  Vec3 h3 = kinv(m[2], m[5], m[8]);
  double n1 = norm(h1), n2 = norm(h2);
  if (n1 < 1e-12 || n2 < 1e-12) return pose;
  // |h1| = s*W_real, |h2| = s*H_real (unit square spans the page)
  pose.aspect = n1 / n2;
  // Sanity: orthogonality of the recovered axes; when the focal guess is badly
  // off this degrades, so clamp extreme answers.
  if (!(pose.aspect > 0.2 && pose.aspect < 5)) return pose;
  // Rect coords (aspect x 1): scale columns so r1, r2 are unit length per rect unit.
  // A rect unit equals the page height, so lambda = 1/n2 for y and aspect/n1 for x (same).
  double lambda = 1.0 / n2;
  Vec3 r1{h1.x / n1, h1.y / n1, h1.z / n1};
  Vec3 r2{h2.x / n2, h2.y / n2, h2.z / n2};
  Vec3 t{h3.x * lambda, h3.y * lambda, h3.z * lambda};
  if (t.z < 0) {
    r1 = {-r1.x, -r1.y, -r1.z};
    r2 = {-r2.x, -r2.y, -r2.z};
    t = {-t.x, -t.y, -t.z};
  }
  // Gram-Schmidt r2 against r1 for a proper rotation.
  double d12 = dot(r1, r2);
  r2 = {r2.x - d12 * r1.x, r2.y - d12 * r1.y, r2.z - d12 * r1.z};
  double nr2 = norm(r2);
  r2 = {r2.x / nr2, r2.y / nr2, r2.z / nr2};
  Vec3 r3 = crossv(r1, r2);
  // Camera centre in plane coords: C = -R^T t
  pose.foot = {float(-dot(r1, t)), float(-dot(r2, t))};
  pose.Z0 = std::fabs(dot(r3, t));
  pose.ok = pose.Z0 > 1e-6;
  return pose;
}

}  // namespace

Mesh buildMesh(const Boundary& b, int W, int H, const MeshOptions& opt) {
  Mesh mesh;
  mesh.cols = std::max(2, opt.cols);
  mesh.rows = std::max(2, opt.rows);
  const double f = opt.focalPx > 0 ? opt.focalPx : 0.75 * std::max(W, H);
  Pose pose = estimatePose(b.corners, W, H, f);
  double A = pose.ok ? pose.aspect : 0;
  if (!(A > 0)) {
    float top = dist(b.corners[0], b.corners[1]), bot = dist(b.corners[3], b.corners[2]);
    float lef = dist(b.corners[0], b.corners[3]), rig = dist(b.corners[1], b.corners[2]);
    A = (top + bot) / std::max(1.f, lef + rig);
  }
  // Image -> rect homography (rect = [0,A] x [0,1]).
  Pt rect[4] = {{0, 0}, {float(A), 0}, {float(A), 1}, {0, 1}};
  H3 toRect, toImg;
  if (!homographyFromQuad(b.corners, rect, toRect)) {
    mesh.src.assign(size_t(mesh.cols) * mesh.rows, b.corners[0]);
    return mesh;
  }
  toImg = invert(toRect);

  const bool curved = opt.flattenCurves && b.curved && b.top.size() >= 2 && b.bottom.size() >= 2 &&
                      b.left.size() >= 2 && b.right.size() >= 2;

  auto mapAll = [&](const std::vector<Pt>& v) {
    std::vector<Pt> o;
    o.reserve(v.size());
    for (auto& p : v) o.push_back(apply(toRect, p));
    return o;
  };

  if (!curved) {
    mesh.aspect = float(A);
    mesh.src.resize(size_t(mesh.cols) * mesh.rows);
    for (int j = 0; j < mesh.rows; ++j)
      for (int i = 0; i < mesh.cols; ++i) {
        Pt r{float(A * i / (mesh.cols - 1)), float(double(j) / (mesh.rows - 1))};
        mesh.src[size_t(j) * mesh.cols + i] = apply(toImg, r);
      }
    return mesh;
  }

  Fn topY = makeFn(mapAll(b.top), true);
  Fn botY = makeFn(mapAll(b.bottom), true);
  Fn leftX = makeFn(mapAll(b.left), false);
  Fn rightX = makeFn(mapAll(b.right), false);

  // Depth-from-foreshortening profiles.
  const int N = 160;
  Pt foot = pose.ok ? pose.foot : Pt{float(A / 2), 0.5f};
  double Z0 = pose.ok ? pose.Z0 : 3.0;
  std::vector<float> xs(N), sCum(N, 0), ys(N), tCum(N, 0);
  {
    double px = 0, pz = 0;
    for (int k = 0; k < N; ++k) {
      float x = float(A * k / (N - 1));
      xs[k] = x;
      double h = std::max(0.2f, botY(x) - topY(x));
      double X = foot.x + (x - foot.x) / h;
      double z = Z0 * (1 - 1 / h);
      if (k > 0) sCum[k] = sCum[k - 1] + float(std::hypot(X - px, z - pz));
      px = X, pz = z;
    }
  }
  {
    double py = 0, pz = 0;
    for (int k = 0; k < N; ++k) {
      float y = float(double(k) / (N - 1));
      ys[k] = y;
      double wv = std::max(0.2, (rightX(y) - leftX(y)) / A);
      double Y = foot.y + (y - foot.y) / wv;
      double z = Z0 * (1 - 1 / wv);
      if (k > 0) tCum[k] = tCum[k - 1] + float(std::hypot(Y - py, z - pz));
      py = Y, pz = z;
    }
  }
  float S = sCum.back(), T = tCum.back();
  if (!(S > 0) || !(T > 0)) S = float(A), T = 1;
  mesh.aspect = S / T;
  for (auto& v : sCum) v /= S;
  for (auto& v : tCum) v /= T;

  const Pt C00{0, 0}, C10{float(A), 0}, C01{0, 1}, C11{float(A), 1};
  mesh.src.resize(size_t(mesh.cols) * mesh.rows);
  for (int j = 0; j < mesh.rows; ++j) {
    float v = float(j) / (mesh.rows - 1);
    float y = invertCumulative(ys, tCum, v);
    float yn = y;
    float lx = leftX(y), rx = rightX(y);
    for (int i = 0; i < mesh.cols; ++i) {
      float u = float(i) / (mesh.cols - 1);
      float x = invertCumulative(xs, sCum, u);
      float xn = float(x / A);
      float ty = topY(x), by = botY(x);
      Pt P;
      P.x = (1 - yn) * x + yn * x + (1 - xn) * lx + xn * rx -
            ((1 - xn) * (1 - yn) * C00.x + xn * (1 - yn) * C10.x + (1 - xn) * yn * C01.x + xn * yn * C11.x);
      P.y = (1 - yn) * ty + yn * by + (1 - xn) * y + xn * y -
            ((1 - xn) * (1 - yn) * C00.y + xn * (1 - yn) * C10.y + (1 - xn) * yn * C01.y + xn * yn * C11.y);
      mesh.src[size_t(j) * mesh.cols + i] = apply(toImg, P);
    }
  }
  return mesh;
}

void warp(const ImageView& src, const Mesh& mesh, int outW, int outH, uint8_t* out) {
  const int bpp = src.format == PixelFormat::GRAY ? 1 : (src.format == PixelFormat::RGB ? 3 : 4);
  const bool bgr = src.format == PixelFormat::BGRA;
  const int W = src.width, H = src.height;
  for (int oy = 0; oy < outH; ++oy) {
    float gv = outH > 1 ? float(oy) / (outH - 1) * (mesh.rows - 1) : 0;
    int j0 = std::min(int(gv), mesh.rows - 2);
    float fv = gv - j0;
    for (int ox = 0; ox < outW; ++ox) {
      float gu = outW > 1 ? float(ox) / (outW - 1) * (mesh.cols - 1) : 0;
      int i0 = std::min(int(gu), mesh.cols - 2);
      float fu = gu - i0;
      const Pt& a = mesh.src[size_t(j0) * mesh.cols + i0];
      const Pt& bb = mesh.src[size_t(j0) * mesh.cols + i0 + 1];
      const Pt& c = mesh.src[size_t(j0 + 1) * mesh.cols + i0];
      const Pt& d = mesh.src[size_t(j0 + 1) * mesh.cols + i0 + 1];
      float sx = (a.x * (1 - fu) + bb.x * fu) * (1 - fv) + (c.x * (1 - fu) + d.x * fu) * fv;
      float sy = (a.y * (1 - fu) + bb.y * fu) * (1 - fv) + (c.y * (1 - fu) + d.y * fu) * fv;
      sx = std::min(std::max(sx, 0.f), float(W - 1));
      sy = std::min(std::max(sy, 0.f), float(H - 1));
      int x0 = int(sx), y0 = int(sy);
      int x1 = std::min(x0 + 1, W - 1), y1 = std::min(y0 + 1, H - 1);
      float fx = sx - x0, fy = sy - y0;
      const uint8_t* p00 = src.data + size_t(y0) * src.stride + size_t(x0) * bpp;
      const uint8_t* p10 = src.data + size_t(y0) * src.stride + size_t(x1) * bpp;
      const uint8_t* p01 = src.data + size_t(y1) * src.stride + size_t(x0) * bpp;
      const uint8_t* p11 = src.data + size_t(y1) * src.stride + size_t(x1) * bpp;
      uint8_t* o = out + (size_t(oy) * outW + ox) * 4;
      for (int ch = 0; ch < 3; ++ch) {
        int sc = bpp == 1 ? 0 : (bgr ? 2 - ch : ch);
        float v = (p00[sc] * (1 - fx) + p10[sc] * fx) * (1 - fy) + (p01[sc] * (1 - fx) + p11[sc] * fx) * fy;
        o[ch] = uint8_t(std::min(255.f, v + 0.5f));
      }
      o[3] = 255;
    }
  }
}

}  // namespace nexcv

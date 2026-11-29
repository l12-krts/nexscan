// Benchmark driver: runs the Nexscan vision core on a PPM photo and prints JSON.
//   bench <in.ppm> <focal_px or 0> [out_flat.ppm] [mode]
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

#include "nexcv.h"

static bool readPPM(const char* path, int& w, int& h, std::vector<uint8_t>& rgb) {
  std::ifstream f(path, std::ios::binary);
  std::string magic;
  f >> magic;
  if (magic != "P6") return false;
  int maxv;
  f >> w >> h >> maxv;
  f.get();
  rgb.resize(size_t(w) * h * 3);
  f.read(reinterpret_cast<char*>(rgb.data()), rgb.size());
  return bool(f);
}

static void writePPM(const char* path, int w, int h, const std::vector<uint8_t>& rgba) {
  std::ofstream f(path, std::ios::binary);
  f << "P6\n" << w << " " << h << "\n255\n";
  for (size_t i = 0; i < size_t(w) * h; ++i) f.write(reinterpret_cast<const char*>(&rgba[i * 4]), 3);
}

static void poly(std::ostream& o, const std::vector<nexcv::Pt>& p) {
  o << "[";
  for (size_t i = 0; i < p.size(); ++i) o << (i ? "," : "") << "[" << p[i].x << "," << p[i].y << "]";
  o << "]";
}

int main(int argc, char** argv) {
  if (argc < 3) {
    std::cerr << "usage: bench in.ppm focal [out.ppm] [mode]\n";
    return 2;
  }
  int w, h;
  std::vector<uint8_t> rgb;
  if (!readPPM(argv[1], w, h, rgb)) {
    std::cerr << "bad ppm\n";
    return 1;
  }
  float focal = float(std::atof(argv[2]));
  nexcv::ImageView v{rgb.data(), w, h, w * 3, nexcv::PixelFormat::RGB};
  auto t0 = std::chrono::steady_clock::now();
  nexcv::DetectOptions live;
  live.refineEdges = false;
  live.processingSize = 384;
  nexcv::Boundary lb = nexcv::detect(v, live);
  auto t1 = std::chrono::steady_clock::now();
  nexcv::Boundary b = nexcv::detect(v);
  auto t2 = std::chrono::steady_clock::now();
  nexcv::MeshOptions mo;
  mo.focalPx = focal;
  nexcv::Mesh m = nexcv::buildMesh(b, w, h, mo);
  auto t3 = std::chrono::steady_clock::now();
  std::ostringstream o;
  auto ms = [](auto a, auto b) { return std::chrono::duration<double, std::milli>(b - a).count(); };
  o << "{\"found\":" << (b.found ? "true" : "false") << ",\"confidence\":" << b.confidence
    << ",\"curved\":" << (b.curved ? "true" : "false") << ",\"aspect\":" << m.aspect;
  o << ",\"live_found\":" << (lb.found ? "true" : "false") << ",\"live_corners\":";
  poly(o, std::vector<nexcv::Pt>(lb.corners, lb.corners + 4));
  o << ",\"corners\":";
  poly(o, std::vector<nexcv::Pt>(b.corners, b.corners + 4));
  o << ",\"top\":";
  poly(o, b.top);
  o << ",\"right\":";
  poly(o, b.right);
  o << ",\"bottom\":";
  poly(o, b.bottom);
  o << ",\"left\":";
  poly(o, b.left);
  // mesh sampled on a 21x21 grid (bilinear in the mesh)
  o << ",\"grid\":[";
  const int G = 21;
  for (int j = 0; j < G; ++j) {
    o << (j ? "," : "") << "[";
    for (int i = 0; i < G; ++i) {
      float gu = float(i) / (G - 1) * (m.cols - 1), gv = float(j) / (G - 1) * (m.rows - 1);
      int i0 = std::min(int(gu), m.cols - 2), j0 = std::min(int(gv), m.rows - 2);
      float fu = gu - i0, fv = gv - j0;
      auto P = [&](int a, int c) { return m.src[size_t(c) * m.cols + a]; };
      float x = (P(i0, j0).x * (1 - fu) + P(i0 + 1, j0).x * fu) * (1 - fv) + (P(i0, j0 + 1).x * (1 - fu) + P(i0 + 1, j0 + 1).x * fu) * fv;
      float y = (P(i0, j0).y * (1 - fu) + P(i0 + 1, j0).y * fu) * (1 - fv) + (P(i0, j0 + 1).y * (1 - fu) + P(i0 + 1, j0 + 1).y * fu) * fv;
      o << (i ? "," : "") << "[" << x << "," << y << "]";
    }
    o << "]";
  }
  o << "]";
  if (argc > 3 && b.found) {
    int oh = 1400, ow = int(oh * m.aspect);
    std::vector<uint8_t> out(size_t(ow) * oh * 4);
    auto t4 = std::chrono::steady_clock::now();
    nexcv::warp(v, m, ow, oh, out.data());
    auto t5 = std::chrono::steady_clock::now();
    int mode = argc > 4 ? std::atoi(argv[4]) : 1;
    nexcv::enhance(out.data(), ow, oh, nexcv::ColorMode(mode), {});
    auto t6 = std::chrono::steady_clock::now();
    writePPM(argv[3], ow, oh, out);
    o << ",\"ms_warp\":" << ms(t4, t5) << ",\"ms_enhance\":" << ms(t5, t6);
  }
  o << ",\"ms_live\":" << ms(t0, t1) << ",\"ms_detect\":" << ms(t1, t2) << ",\"ms_mesh\":" << ms(t2, t3) << "}";
  std::cout << o.str() << std::endl;
  return 0;
}

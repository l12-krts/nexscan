// Live-tracking jitter benchmark: runs the live detector over a sequence of
// frames (PPM files), optionally feeding each result back as the next prior.
//   live_bench <prior 0|1> frame0.ppm frame1.ppm ...
// Prints one line per frame: found x0 y0 x1 y1 x2 y2 x3 y3
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <string>
#include <vector>

#include "nexcv.h"

static bool readPPM(const char* path, int& w, int& h, std::vector<uint8_t>& rgb) {
  std::ifstream f(path, std::ios::binary);
  std::string magic;
  int maxv;
  f >> magic >> w >> h >> maxv;
  f.get();
  rgb.resize(size_t(w) * h * 3);
  f.read(reinterpret_cast<char*>(rgb.data()), rgb.size());
  return magic == "P6" && bool(f);
}

int main(int argc, char** argv) {
  bool usePrior = std::atoi(argv[1]) != 0;
  nexcv::DetectOptions o;
  o.refineEdges = false;
  o.processingSize = 384;
  for (int i = 2; i < argc; ++i) {
    int w, h;
    std::vector<uint8_t> rgb;
    if (!readPPM(argv[i], w, h, rgb)) return 1;
    nexcv::ImageView v{rgb.data(), w, h, w * 3, nexcv::PixelFormat::RGB};
    nexcv::Boundary b = nexcv::detect(v, o);
    std::printf("%d", b.found ? 1 : 0);
    for (auto& p : b.corners) std::printf(" %.3f %.3f", p.x / w, p.y / h);
    std::printf("\n");
    if (usePrior && b.found) {
      o.hasPrior = true;
      for (int k = 0; k < 4; ++k) o.prior[k] = b.corners[k];
    } else if (usePrior) {
      o.hasPrior = false;
    }
  }
  return 0;
}

// Nexscan vision core — dependency-free C++17.
//
// Shared by the iOS (Objective-C++) and Android (JNI) native modules and by the
// Linux benchmark harness in tools/vision-bench. Everything here works on plain
// pixel buffers so it can be unit-tested without a phone.
//
// Pipeline:
//   detect()        find the page: 4 corners + 4 boundary polylines (curved edges
//                   of bent paper / open books are followed, not straightened)
//   refine()        re-fit boundary curves around user-adjusted corners
//   buildMesh()     model the page surface from its boundary (homography for the
//                   flat part + depth-from-foreshortening for curl) and produce a
//                   dense output->source sampling mesh
//   warp()          resample the photo through the mesh (bilinear, full res)
//   enhance()       colour modes: original / auto-enhance (shadow removal,
//                   paper whitening) / grayscale / black & white, plus manual
//                   brightness, contrast and temperature
#pragma once

#include <cstdint>
#include <vector>

namespace nexcv {

struct Pt {
  float x = 0, y = 0;
};

enum class PixelFormat { RGBA, BGRA, RGB, GRAY };

struct ImageView {
  const uint8_t* data = nullptr;
  int width = 0, height = 0;
  int stride = 0;  // bytes per row
  PixelFormat format = PixelFormat::RGBA;
};

struct Boundary {
  bool found = false;
  float confidence = 0;  // 0..1
  // Clockwise from top-left of the page as it should appear upright.
  Pt corners[4];
  // Polylines between corners, each starting and ending exactly at its corners:
  // top TL->TR, right TR->BR, bottom BL->BR, left TL->BL.
  std::vector<Pt> top, right, bottom, left;
  bool curved = false;  // true when any edge deviates measurably from a line
};

struct DetectOptions {
  int processingSize = 512;  // long side of the analysis image
  bool refineEdges = true;   // follow edges at higher resolution and fit curves
  int refineSize = 1600;     // long side used for edge refinement
  // Live tracking: the page found in the previous frame (input pixels). It is
  // re-fitted to this frame's edges and favoured over look-alike candidates,
  // so the outline doesn't hop between near-equal interpretations.
  bool hasPrior = false;
  Pt prior[4];
};

Boundary detect(const ImageView& img, const DetectOptions& opt = {});

// Re-fit the boundary curves around corners the user dragged. Corners stay
// exactly where the user put them; edges snap to nearby paper edges when the
// evidence is strong and stay straight otherwise.
Boundary refine(const ImageView& img, const Pt corners[4], int refineSize = 1600);

struct Mesh {
  int cols = 0, rows = 0;   // grid resolution
  std::vector<Pt> src;      // rows*cols source-image points, row-major
  float aspect = 1;         // output width / height of the flattened page
};

struct MeshOptions {
  float focalPx = 0;   // camera focal length in pixels of the analysed image; 0 = assume phone camera
  bool flattenCurves = true;
  int cols = 64, rows = 64;
};

Mesh buildMesh(const Boundary& b, int imageWidth, int imageHeight, const MeshOptions& opt = {});

// Resample `src` through `mesh` into an RGBA buffer of outW x outH.
void warp(const ImageView& src, const Mesh& mesh, int outW, int outH, uint8_t* outRGBA);

enum class ColorMode { Original = 0, Enhance = 1, Grayscale = 2, BlackWhite = 3 };

struct Adjustments {
  float brightness = 0;   // -1..1
  float contrast = 0;     // -1..1
  float temperature = 0;  // -1 (cool) .. 1 (warm)
};

// In-place on an RGBA buffer (row stride = w*4).
void enhance(uint8_t* rgba, int w, int h, ColorMode mode, const Adjustments& adj);

// Convenience for callers that only know corners (straight edges).
Boundary boundaryFromCorners(const Pt corners[4]);

}  // namespace nexcv

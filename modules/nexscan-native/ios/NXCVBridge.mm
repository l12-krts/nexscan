#import "NXCVBridge.h"

#include <algorithm>
#include <vector>

#include "../cpp/nexcv.h"
#include "../cpp/nexcv_codec.h"

using namespace nexcv;

static NSArray *ptsToArray(const std::vector<Pt> &v) {
  NSMutableArray *a = [NSMutableArray arrayWithCapacity:v.size()];
  for (const auto &p : v) [a addObject:@[ @(p.x), @(p.y) ]];
  return a;
}

static NSDictionary *boundaryToDict(const Boundary &b) {
  std::vector<Pt> corners(b.corners, b.corners + 4);
  return @{
    @"found" : @(b.found),
    @"confidence" : @(b.confidence),
    @"curved" : @(b.curved),
    @"corners" : ptsToArray(corners),
    @"top" : ptsToArray(b.top),
    @"right" : ptsToArray(b.right),
    @"bottom" : ptsToArray(b.bottom),
    @"left" : ptsToArray(b.left),
  };
}

static std::vector<Pt> arrayToPts(id obj) {
  std::vector<Pt> v;
  if (![obj isKindOfClass:[NSArray class]]) return v;
  for (id p in (NSArray *)obj) {
    if ([p isKindOfClass:[NSArray class]] && [(NSArray *)p count] >= 2) {
      v.push_back({[((NSArray *)p)[0] floatValue], [((NSArray *)p)[1] floatValue]});
    }
  }
  return v;
}

static Boundary dictToBoundary(NSDictionary *d) {
  Boundary b;
  b.found = [d[@"found"] boolValue];
  b.confidence = [d[@"confidence"] floatValue];
  b.curved = [d[@"curved"] boolValue];
  auto c = arrayToPts(d[@"corners"]);
  for (size_t i = 0; i < 4 && i < c.size(); ++i) b.corners[i] = c[i];
  b.top = arrayToPts(d[@"top"]);
  b.right = arrayToPts(d[@"right"]);
  b.bottom = arrayToPts(d[@"bottom"]);
  b.left = arrayToPts(d[@"left"]);
  if (b.top.size() < 2 || b.right.size() < 2 || b.bottom.size() < 2 || b.left.size() < 2) {
    Boundary s = boundaryFromCorners(b.corners);
    s.confidence = b.confidence;
    return s;
  }
  return b;
}

@implementation NXCVBridge

+ (NSDictionary *)detect:(const uint8_t *)data
                   width:(int)width
                  height:(int)height
                  stride:(int)stride
                  format:(NXCVPixelFormat)format
                    live:(BOOL)live
                   prior:(NSArray<NSArray<NSNumber *> *> *)prior {
  ImageView v{data, width, height, stride, format == NXCVPixelFormatBGRA ? PixelFormat::BGRA : PixelFormat::RGBA};
  DetectOptions o;
  if (live) {
    o.refineEdges = false;
    o.processingSize = 384;
  }
  auto pr = arrayToPts(prior);
  if (pr.size() == 4) {
    o.hasPrior = true;
    for (int i = 0; i < 4; ++i) o.prior[i] = pr[i];
  }
  return boundaryToDict(detect(v, o));
}

+ (NSDictionary *)refine:(const uint8_t *)data
                   width:(int)width
                  height:(int)height
                  stride:(int)stride
                 corners:(NSArray<NSArray<NSNumber *> *> *)corners {
  auto c = arrayToPts(corners);
  if (c.size() != 4) return boundaryToDict(Boundary{});
  Pt q[4] = {c[0], c[1], c[2], c[3]};
  ImageView v{data, width, height, stride, PixelFormat::RGBA};
  return boundaryToDict(refine(v, q));
}

+ (NSData *)flatten:(const uint8_t *)data
              width:(int)width
             height:(int)height
             stride:(int)stride
           boundary:(NSDictionary *)boundary
            focalPx:(float)focalPx
            maxSide:(int)maxSide
        flattenCurl:(BOOL)flattenCurl
           outWidth:(int *)outWidth
          outHeight:(int *)outHeight {
  Boundary b = dictToBoundary(boundary);
  MeshOptions mo;
  mo.focalPx = focalPx;
  mo.flattenCurves = flattenCurl;
  Mesh m = buildMesh(b, width, height, mo);
  if (m.src.empty()) return nil;
  int ow = 0, oh = 0;
  outputSize(b, m.aspect, maxSide > 0 ? maxSide : 3508, ow, oh);
  NSMutableData *out = [NSMutableData dataWithLength:size_t(ow) * oh * 4];
  ImageView v{data, width, height, stride, PixelFormat::RGBA};
  warp(v, m, ow, oh, (uint8_t *)out.mutableBytes);
  *outWidth = ow;
  *outHeight = oh;
  return out;
}

+ (void)enhance:(uint8_t *)rgba
          width:(int)width
         height:(int)height
           mode:(int)mode
     brightness:(float)brightness
       contrast:(float)contrast
    temperature:(float)temperature {
  Adjustments a;
  a.brightness = brightness;
  a.contrast = contrast;
  a.temperature = temperature;
  nexcv::enhance(rgba, width, height, ColorMode(std::max(0, std::min(3, mode))), a);
}

@end

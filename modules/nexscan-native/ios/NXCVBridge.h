// Objective-C face of the C++ vision core, callable from Swift.
// All boundaries are dictionaries in *pixel* coordinates of the image passed in:
//   { found, confidence, curved, corners: [[x,y] x4], top/right/bottom/left: [[x,y]...] }
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

typedef NS_ENUM(NSInteger, NXCVPixelFormat) {
  NXCVPixelFormatRGBA = 0,
  NXCVPixelFormatBGRA = 1,
};

@interface NXCVBridge : NSObject

/// Live (fast) or full (refined) detection.
+ (NSDictionary *)detect:(const uint8_t *)data
                   width:(int)width
                  height:(int)height
                  stride:(int)stride
                  format:(NXCVPixelFormat)format
                    live:(BOOL)live
                   prior:(nullable NSArray<NSArray<NSNumber *> *> *)prior;

/// Fit edges around user-placed corners ([[x,y] x4], TL TR BR BL).
+ (NSDictionary *)refine:(const uint8_t *)data
                   width:(int)width
                  height:(int)height
                  stride:(int)stride
                 corners:(NSArray<NSArray<NSNumber *> *> *)corners;

/// Flatten the page into a newly allocated RGBA buffer.
+ (nullable NSData *)flatten:(const uint8_t *)data
                       width:(int)width
                      height:(int)height
                      stride:(int)stride
                    boundary:(NSDictionary *)boundary
                     focalPx:(float)focalPx
                     maxSide:(int)maxSide
                 flattenCurl:(BOOL)flattenCurl
                    outWidth:(int *)outWidth
                   outHeight:(int *)outHeight;

/// Colour mode + manual adjustments, in place on RGBA.
+ (void)enhance:(uint8_t *)rgba
          width:(int)width
         height:(int)height
           mode:(int)mode
     brightness:(float)brightness
       contrast:(float)contrast
    temperature:(float)temperature;

@end

NS_ASSUME_NONNULL_END

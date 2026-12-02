# Nexscan

A document scanner for iOS and Android, built with Expo. Nexscan finds the page in the camera feed, follows curled and bent paper (including open books), flattens it, cleans up the colour, and exports PDFs (plain or searchable), Word, plain text or photos.

## Install a build

Every push builds both apps in GitHub Actions and publishes them to the **`nexscan-latest`** pre-release on the repository's Releases page:

- **`Nexscan-unsigned.ipa`**: an unsigned iOS build. Sideload it with AltStore, SideStore or Sideloadly; they sign it with your Apple ID.
- **`Nexscan.apk`**: an installable Android build (release build signed with the debug key).

Nexscan uses its own native code, so it runs in these builds or a development build, not in Expo Go.

## How scanning works

The vision code is a dependency-free C++17 library in `modules/nexscan-native/cpp`, shared by iOS (Objective-C++ bridge) and Android (JNI).

1. **Detection.** Several independent cues propose where the page is: brightness, distance from the colours around the frame edge, "paperness" (bright and unsaturated), regions enclosed by colour edges, and text density. Each proposal becomes a quadrilateral and is scored by how well its sides sit on continuous edges of one contrast polarity. Neighbouring proposals are merged, so an open book whose pages are lit differently is still found as one spread.
2. **Edge tracing.** Each side is traced at high resolution with a dynamic-programming (Viterbi) path. It must be continuous along the whole side, so it follows the real paper edge, curved or not, instead of jumping onto headings or tables. Corners are re-intersected from the edge tangents.
3. **Flattening.** The four corners of a sheet bent along one axis are coplanar. The camera's focal length gives that plane's pose and the true aspect ratio. In the rectified view, how much each column of the page shrinks tells its depth, so the 3D arc length of curls and book spines is recovered and text near a spine is un-squashed. A Coons patch between the four traced edges maps every output pixel.
4. **Colour.** Auto enhance removes shadows and colour casts by dividing out an estimate of the paper's illumination, then sets the ink black point. Coloured graphics keep their colour. There are also Original, Grayscale, and adaptive Black & White modes, plus brightness, contrast and warmth.

### Accuracy

`tools/vision-bench` renders document photos with exact ground truth (flat, curled, wavy, folded and open-book pages at random angles over dark, wooden, light, patterned and cluttered backgrounds, with shadows, noise, blur and JPEG artefacts) and scores the pipeline. On 168 fresh scenes every page was found. Median corner error is 0.06–0.4% of the page diagonal, and 93% of scenes are "near-perfect" (corners within 1%, every dewarped point within 2%). CI runs this benchmark on every push. See `tools/vision-bench/README.md`.

## App

- **Camera** (Figma "Empty Scan" / "Pages Scanned"): live outline of the detected page, glass shutter, thumbnails with remove buttons, import from Photos, torch, Recents.
- **Scan View**: rename, page fan (tap to edit, press and hold then drag to reorder), export panel.
- **Page editor**: grows out of the tapped thumbnail. Crop has corner handles with a magnifier loupe, auto-detect, full photo and rotate. Color has Auto, Original, Gray and B&W modes, live sliders and reset.
- **Recents**: every saved scan.
- **Export**: PDF, searchable PDF (invisible OCR text layer), DOCX, TXT, save to Photos; page size Fit, A4 or Letter; quality slider; Copy Text.

Platform styling:

- **iOS 26+**: real Liquid Glass (`expo-glass-effect`) wherever the Figma uses Glass. Native SwiftUI segmented controls and sliders (`@expo/ui`). SF Pro and SF Symbols. Continuous corners matching the Figma's 60% smoothing. Interruptible springs throughout.
- **iOS 16.4–25**: the same layout with system material blur instead of glass.
- **Android**: the Figma's Android styling (translucent fills with hairline strokes, regular rounding), Material 3 controls (Jetpack Compose via `@expo/ui`), Inter and Material Symbols, and Material emphasized ease-out motion.

Both platforms respect Reduce Motion and use haptics for shutter, snaps, lifts and results.

### Text recognition

- iOS: Apple Vision. Android: ML Kit (on-device, bundled Latin model).
- Languages neither platform recognises (Greek on Android, and on iOS if Vision lacks it) fall back to Tesseract running on-device in a hidden WebView. It downloads the language data once (about 4 MB per language), then works offline.

## Development

```bash
npm install
npx expo run:ios       # or: npx expo run:android
```

```bash
npx tsc --noEmit && npx expo lint
```

A browser preview with sample data (no camera) is available for UI review: `npx expo start --web`.

Project layout:

```
src/app/                 screens (Expo Router)
src/components/          UI; components/native/ wraps SwiftUI / Compose controls
src/lib/                 store, processing pipeline, motion, OCR, exports
modules/nexscan-native/  local Expo module: camera views, bridges, C++ core
tools/vision-bench/      scene renderer + accuracy benchmark
```

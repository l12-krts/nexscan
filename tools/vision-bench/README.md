# Vision benchmark

Measures the Nexscan C++ vision core (`modules/nexscan-native/cpp`) against
rendered document photos with exact ground truth: flat sheets, curls, waves,
folds and open books, photographed at random angles over dark, wooden,
light (low-contrast), patterned and cluttered backgrounds, with cast shadows,
light fall-off, colour casts, defocus, sensor noise and JPEG compression.
`--hard` adds steeper angles, low light, more blur and noise.

```bash
pip install opencv-python-headless numpy pillow
python3 render_scenes.py --out out/a --count 40 --seed 1
python3 render_scenes.py --out out/h --count 20 --seed 2 --hard
g++ -O2 -std=c++17 -I../../modules/nexscan-native/cpp bench.cpp ../../modules/nexscan-native/cpp/*.cpp -o bench
python3 evaluate.py --bench ./bench --scenes out/a out/h --overlay out/overlays --flat out/flat
```

Metrics are relative to the page diagonal in the photo:

- `corner%`: worst corner error after full detection and refinement
- `live%`: worst corner error of the fast live-preview detector
- `gridμ%` / `gridmax%`: where the flattened page samples 21×21 document
  points versus where they really are (measures the dewarp)
- `aspect%`: output width/height versus the real sheet

Results on 168 fresh scenes (120 normal + 48 hard):

| kind | found | corner (median) | dewarp grid max (median) | aspect (median) |
|------|-------|-----------------|--------------------------|-----------------|
| flat | 47/47 | 0.06% | 0.30% | 0.04% |
| fold | 18/18 | 0.08% | 0.46% | 0.09% |
| curl | 22/22 | 0.39% | 0.55% | 0.48% |
| wave | 30/30 | 0.30% | 0.42% | 0.47% |
| book | 51/51 | 0.22% | 0.94% | 2.52% |

157/168 are "near-perfect" (corner < 1% and every dewarp sample < 2%). The
rest are open books on desks the same colour as a page, and pages bent so far
that part of their back faces the camera. The corner editor covers those.

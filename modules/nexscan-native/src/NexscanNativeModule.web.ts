// Web preview stub: lets the UI run in a browser for design review.
// Real scanning needs the iOS/Android native module.
import type { Boundary, ColorOptions, DetectionResult, FlattenOptions, ImageResult, NormPoint, OcrResult } from './types';

const demoBoundary: Boundary = {
  found: true,
  confidence: 0.9,
  curved: false,
  corners: [
    [0.12, 0.1],
    [0.88, 0.12],
    [0.9, 0.9],
    [0.1, 0.88],
  ],
  top: [
    [0.12, 0.1],
    [0.88, 0.12],
  ],
  right: [
    [0.88, 0.12],
    [0.9, 0.9],
  ],
  bottom: [
    [0.1, 0.88],
    [0.9, 0.9],
  ],
  left: [
    [0.12, 0.1],
    [0.1, 0.88],
  ],
};

export default {
  async getCameraPermissionAsync() {
    return 'granted';
  },
  async requestCameraPermissionAsync() {
    return 'granted';
  },
  async detectDocumentAsync(): Promise<DetectionResult> {
    return { width: 1200, height: 1600, focalPx: 0, boundary: demoBoundary };
  },
  async refineBoundaryAsync(_uri: string, corners: NormPoint[]): Promise<Boundary> {
    return { ...demoBoundary, corners: corners as Boundary['corners'] };
  },
  async flattenPageAsync(uri: string, _b: Boundary, _o: FlattenOptions): Promise<ImageResult> {
    return { uri, width: 1240, height: 1754 };
  },
  async applyColorAsync(uri: string, _o: ColorOptions): Promise<ImageResult> {
    return { uri, width: 1240, height: 1754 };
  },
  async supportedOcrLanguagesAsync() {
    return ['en'];
  },
  async recognizeTextAsync(): Promise<OcrResult> {
    return { lines: [], engine: 'vision', languages: [], width: 1, height: 1 };
  },
};

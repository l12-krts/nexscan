import NexscanNative from './src/NexscanNativeModule';
import type {
  Boundary,
  ColorOptions,
  DetectionResult,
  FlattenOptions,
  ImageResult,
  NormPoint,
  OcrResult,
  PermissionStatus,
} from './src/types';

export * from './src/types';
export { NexscanCameraView, type NexscanCameraViewProps } from './src/NexscanCameraView';

function toStatus(r: string | { status?: string; granted?: boolean }): PermissionStatus {
  const s = typeof r === 'string' ? r : (r.status ?? (r.granted ? 'granted' : 'undetermined'));
  return s === 'granted' || s === 'denied' ? s : 'undetermined';
}

export async function getCameraPermissionAsync(): Promise<PermissionStatus> {
  return toStatus(await NexscanNative.getCameraPermissionAsync());
}

export async function requestCameraPermissionAsync(): Promise<PermissionStatus> {
  return toStatus(await NexscanNative.requestCameraPermissionAsync());
}

/** Full-quality page detection on a photo (captured or imported). */
export function detectDocumentAsync(uri: string): Promise<DetectionResult> {
  return NexscanNative.detectDocumentAsync(uri);
}

/** Fit (curved) edges around corners the user placed. */
export function refineBoundaryAsync(uri: string, corners: NormPoint[]): Promise<Boundary> {
  return NexscanNative.refineBoundaryAsync(uri, corners);
}

/** Perspective + curl correction into a new JPEG. */
export function flattenPageAsync(uri: string, boundary: Boundary, options: FlattenOptions = {}): Promise<ImageResult> {
  return NexscanNative.flattenPageAsync(uri, boundary, options);
}

/** Colour mode and manual adjustments on a flattened page. */
export function applyColorAsync(uri: string, options: ColorOptions): Promise<ImageResult> {
  return NexscanNative.applyColorAsync(uri, options);
}

/** Two-letter codes the platform recogniser handles natively. */
export function supportedOcrLanguagesAsync(): Promise<string[]> {
  return NexscanNative.supportedOcrLanguagesAsync();
}

export function recognizeTextAsync(uri: string, languages: string[]): Promise<OcrResult> {
  return NexscanNative.recognizeTextAsync(uri, languages);
}

/** A boundary along the image edges, used when nothing is detected. */
export function fullFrameBoundary(inset = 0.06): Boundary {
  const a = inset;
  const b = 1 - inset;
  return {
    found: false,
    confidence: 0,
    curved: false,
    corners: [
      [a, a],
      [b, a],
      [b, b],
      [a, b],
    ],
    top: [
      [a, a],
      [b, a],
    ],
    right: [
      [b, a],
      [b, b],
    ],
    bottom: [
      [a, b],
      [b, b],
    ],
    left: [
      [a, a],
      [a, b],
    ],
  };
}

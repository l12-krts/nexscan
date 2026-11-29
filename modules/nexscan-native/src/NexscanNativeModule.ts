import { requireNativeModule } from 'expo-modules-core';

import type {
  Boundary,
  ColorOptions,
  DetectionResult,
  FlattenOptions,
  ImageResult,
  NormPoint,
  OcrResult,
} from './types';

type PermissionResponse = string | { status?: string; granted?: boolean };

type NexscanNativeModuleType = {
  getCameraPermissionAsync(): Promise<PermissionResponse>;
  requestCameraPermissionAsync(): Promise<PermissionResponse>;
  detectDocumentAsync(uri: string): Promise<DetectionResult>;
  refineBoundaryAsync(uri: string, corners: NormPoint[]): Promise<Boundary>;
  flattenPageAsync(uri: string, boundary: Boundary, options: FlattenOptions): Promise<ImageResult>;
  applyColorAsync(uri: string, options: ColorOptions): Promise<ImageResult>;
  supportedOcrLanguagesAsync(): Promise<string[]>;
  recognizeTextAsync(uri: string, languages: string[]): Promise<OcrResult>;
};

export default requireNativeModule<NexscanNativeModuleType>('NexscanNative');

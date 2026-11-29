/** A point normalised to 0..1 of the image's upright width/height. */
export type NormPoint = [x: number, y: number];

/**
 * The page outline. Corners run clockwise from top-left. Edges are polylines
 * that start and end exactly on their corners and follow curved paper:
 * top TL→TR, right TR→BR, bottom BL→BR, left TL→BL.
 */
export type Boundary = {
  found: boolean;
  confidence: number;
  curved: boolean;
  corners: [NormPoint, NormPoint, NormPoint, NormPoint];
  top: NormPoint[];
  right: NormPoint[];
  bottom: NormPoint[];
  left: NormPoint[];
};

export type LiveDocumentEvent = Boundary & {
  /** Size of the upright analysis frame the corners are normalised to. */
  frameWidth: number;
  frameHeight: number;
};

export type CapturedPhoto = {
  uri: string;
  width: number;
  height: number;
  /** Camera focal length in pixels of this photo (0 if unknown). */
  focalPx: number;
};

export type DetectionResult = {
  width: number;
  height: number;
  focalPx: number;
  boundary: Boundary;
};

export type ImageResult = { uri: string; width: number; height: number };

export enum ColorMode {
  Original = 0,
  Enhance = 1,
  Grayscale = 2,
  BlackWhite = 3,
}

export type ColorOptions = {
  mode: ColorMode;
  /** -1..1 */
  brightness?: number;
  /** -1..1 */
  contrast?: number;
  /** -1 (cool) .. 1 (warm) */
  temperature?: number;
  /** Downscale so the long side is at most this (0 = full size). */
  maxSide?: number;
  quality?: number;
  outputUri?: string;
};

export type FlattenOptions = {
  focalPx?: number;
  maxSide?: number;
  /** Straighten curled pages / book spreads (default true). */
  flattenCurl?: boolean;
  outputUri?: string;
};

export type OcrLine = {
  text: string;
  confidence: number;
  /** Normalised box, top-left origin. */
  x: number;
  y: number;
  width: number;
  height: number;
};

export type OcrResult = {
  lines: OcrLine[];
  engine: 'vision' | 'mlkit' | 'tesseract';
  languages: string[];
  width: number;
  height: number;
};

export type PermissionStatus = 'granted' | 'denied' | 'undetermined';

export type CameraViewRef = {
  takePictureAsync(): Promise<CapturedPhoto>;
};

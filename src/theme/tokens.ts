import { Platform, type TextStyle } from 'react-native';

/**
 * Colours from the Figma file (dark) plus a matching light theme.
 * The camera screen is always dark: a viewfinder should never flash white.
 */
export const palette = {
  dark: {
    background: '#222222',
    surface: '#2A2A2A',
    surfaceRaised: '#333335',
    text: '#FFFFFF',
    textSecondary: '#BABABA',
    textTertiary: '#8A8A8E',
    separator: 'rgba(255,255,255,0.10)',
    stroke: '#555555',
    accent: '#4498FF',
    accentPressed: '#2F86F2',
    onAccent: '#FFFFFF',
    danger: '#FF5C5C',
    scrim: 'rgba(0,0,0,0.55)',
    glassFill: 'rgba(214,214,214,0.20)',
    glassFillAndroid: 'rgba(214,214,214,0.50)',
    chipFill: 'rgba(255,255,255,0.08)',
  },
  light: {
    background: '#F2F2F4',
    surface: '#FFFFFF',
    surfaceRaised: '#FFFFFF',
    text: '#111113',
    textSecondary: '#6B6B70',
    textTertiary: '#9A9AA0',
    separator: 'rgba(0,0,0,0.08)',
    stroke: '#D0D0D5',
    accent: '#1F7BF2',
    accentPressed: '#1569D6',
    onAccent: '#FFFFFF',
    danger: '#E5484D',
    scrim: 'rgba(0,0,0,0.35)',
    glassFill: 'rgba(255,255,255,0.55)',
    glassFillAndroid: 'rgba(255,255,255,0.80)',
    chipFill: 'rgba(0,0,0,0.05)',
  },
} as const;

export type Palette = { [K in keyof typeof palette.dark]: string };

/** Figma radii. iOS frames use 60% corner smoothing → `borderCurve: 'continuous'`. */
export const radius = {
  preview: 48,
  thumb: 36,
  panel: 32,
  card: 24,
  control: 14,
} as const;

export const isIOS = Platform.OS === 'ios';
export const isAndroid = Platform.OS === 'android';

/** Continuous (squircle) corners on iOS, regular rounding elsewhere. */
export const smooth = isIOS ? ({ borderCurve: 'continuous' } as const) : {};

/**
 * Type scale. iOS uses SF Pro (system) so it gets optical sizing; Android uses
 * Inter from the Figma. Tracking tightens as size grows.
 */
const family = Platform.select({ android: 'Inter', default: undefined });

function face(size: number, weight: TextStyle['fontWeight'], tracking: number, lineHeight?: number): TextStyle {
  return {
    fontFamily: family,
    fontSize: size,
    fontWeight: weight,
    letterSpacing: tracking,
    lineHeight: lineHeight ?? Math.round(size * 1.2),
  };
}

export const type = {
  brand: face(26, '600', isIOS ? -0.7 : -1.2, 30),
  title: face(26, '600', isIOS ? -0.6 : -1.0, 30),
  heading: face(24, '500', isIOS ? -0.4 : -0.5, 28),
  headline: face(17, '600', isIOS ? -0.4 : -0.2, 22),
  body: face(16, '400', isIOS ? -0.3 : -0.1, 22),
  label: face(16, '500', isIOS ? -0.3 : -0.3, 20),
  callout: face(15, '500', isIOS ? -0.2 : -0.1, 20),
  footnote: face(13, '500', isIOS ? -0.08 : 0, 18),
  caption: face(12, '500', 0, 16),
} as const;

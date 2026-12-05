import { BlurView } from 'expo-blur';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { isAndroid, isIOS, palette, smooth } from '@/theme/tokens';

import { useGlassTarget } from './GlassTarget';

/**
 * Every "Glass" layer in the Figma.
 *
 *  - iOS 26+: real Liquid Glass (UIGlassEffect via expo-glass-effect).
 *  - iOS < 26: system material blur with the same continuous corners.
 *  - Android 12+: a real backdrop blur of whatever is underneath (when the
 *    surface sits over a GlassBackdrop) with a very faint outline and
 *    ordinary rounding.
 *  - Android without blur (older versions, or nothing to blur): opaque, in
 *    the background colour, with the same faint outline.
 */
export const liquidGlass = isIOS && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

type Tone = 'neutral' | 'accent' | 'light';

const androidCanBlur = isAndroid && typeof Platform.Version === 'number' && Platform.Version >= 31;

// Blurred: a light wash over the blur. Opaque: the app background.
const androidTone: Record<Tone, { wash: string; solid: string; stroke: string; tint: 'dark' | 'light' }> = {
  neutral: { wash: 'rgba(214,214,214,0.14)', solid: palette.dark.background, stroke: 'rgba(255,255,255,0.10)', tint: 'dark' },
  accent: { wash: 'rgba(68,152,255,0.72)', solid: palette.dark.accent, stroke: 'rgba(255,255,255,0.16)', tint: 'dark' },
  light: { wash: 'rgba(255,255,255,0.40)', solid: '#E9E9EB', stroke: 'rgba(255,255,255,0.22)', tint: 'light' },
};

const blurFallbackTone: Record<Tone, string> = {
  neutral: 'rgba(214,214,214,0.20)',
  accent: 'rgba(68,152,255,0.75)',
  light: 'rgba(255,255,255,0.18)',
};

export type GlassSurfaceProps = {
  style?: StyleProp<ViewStyle>;
  radius: number;
  tone?: Tone;
  interactive?: boolean;
  children?: ReactNode;
  /** Tone fill to blend into the glass (iOS 26). */
  tint?: string;
};

export function GlassSurface({ style, radius, tone = 'neutral', interactive, tint, children }: GlassSurfaceProps) {
  const target = useGlassTarget();
  const shape: ViewStyle = { borderRadius: radius, overflow: 'hidden', ...smooth };

  if (liquidGlass) {
    return (
      <GlassView
        style={[shape, style]}
        glassEffectStyle="regular"
        isInteractive={interactive}
        tintColor={tint ?? (tone === 'accent' ? 'rgba(68,152,255,0.75)' : undefined)}
        colorScheme="dark">
        {children}
      </GlassView>
    );
  }

  if (isAndroid) {
    const t = androidTone[tone];
    const outline = { borderWidth: StyleSheet.hairlineWidth, borderColor: t.stroke };
    if (androidCanBlur && target) {
      return (
        <View style={[shape, style]}>
          <BlurView
            blurTarget={target}
            blurMethod="dimezisBlurViewSdk31Plus"
            tint={t.tint}
            intensity={45}
            style={[StyleSheet.absoluteFill, { borderRadius: radius }]}
          />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: t.wash, borderRadius: radius }, outline]} />
          {children}
        </View>
      );
    }
    return <View style={[shape, { backgroundColor: t.solid }, outline, style]}>{children}</View>;
  }

  // iOS 16–25 (and web previews): material blur + Figma fill.
  return (
    <View style={[shape, style]}>
      <BlurView tint="systemThinMaterialDark" intensity={60} style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: blurFallbackTone[tone] }]} />
      {children}
    </View>
  );
}

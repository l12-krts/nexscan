import { BlurView } from 'expo-blur';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { isAndroid, isIOS, smooth } from '@/theme/tokens';

/**
 * Every "Glass" layer in the Figma.
 *
 *  - iOS 26+: real Liquid Glass (UIGlassEffect via expo-glass-effect).
 *  - iOS < 26: system material blur with the same continuous corners.
 *  - Android: the Figma's Android styling, a translucent fill with a hairline
 *    stroke and ordinary rounding (no glass).
 */
export const liquidGlass = isIOS && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

type Tone = 'neutral' | 'accent' | 'light';

const androidTone: Record<Tone, { fill: string; stroke: string }> = {
  neutral: { fill: 'rgba(214,214,214,0.50)', stroke: '#555555' },
  accent: { fill: 'rgba(68,152,255,0.75)', stroke: '#519FFF' },
  light: { fill: 'rgba(255,255,255,0.10)', stroke: '#E5E5E5' },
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
    return (
      <View style={[shape, { backgroundColor: t.fill, borderWidth: StyleSheet.hairlineWidth * 2, borderColor: t.stroke }, style]}>
        {children}
      </View>
    );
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

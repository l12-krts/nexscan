import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { GlassSurface } from './GlassSurface';
import { Icon, type IconName } from './Icon';
import { PressableScale } from './Pressable';

/** Circular glass control used across the app (torch, import, close…). */
export function GlassIconButton({
  icon,
  size = 44,
  iconSize,
  tone = 'neutral',
  color = '#fff',
  onPress,
  accessibilityLabel,
  style,
  children,
}: {
  icon?: IconName;
  size?: number;
  iconSize?: number;
  tone?: 'neutral' | 'accent' | 'light';
  color?: string;
  onPress?: () => void;
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[{ width: size, height: size }, style]}>
      <GlassSurface radius={size / 2} tone={tone} interactive style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, styles.center]} pointerEvents="none">
        {children ??
          (icon === 'close' ? (
            <CrossGlyph size={iconSize ?? Math.round(size * 0.42)} color={color} />
          ) : icon ? (
            <Icon name={icon} size={iconSize ?? Math.round(size * 0.45)} color={color} />
          ) : null)}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
});

/**
 * The × drawn as geometry rather than a font glyph, so it sits exactly in the
 * centre of its circle on every platform.
 */
function CrossGlyph({ size, color }: { size: number; color: string }) {
  const a = size * 0.18;
  const b = size * 0.82;
  return (
    <Svg width={size} height={size}>
      <Path d={`M${a} ${a}L${b} ${b}M${b} ${a}L${a} ${b}`} stroke={color} strokeWidth={Math.max(1.6, size * 0.12)} strokeLinecap="round" />
    </Svg>
  );
}

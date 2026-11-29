import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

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
        {children ?? (icon ? <Icon name={icon} size={iconSize ?? Math.round(size * 0.45)} color={color} /> : null)}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
});

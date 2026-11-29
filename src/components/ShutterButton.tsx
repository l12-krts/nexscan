import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { animate } from '@/lib/motion';

import { GlassSurface } from './GlassSurface';

/**
 * Figma "Frame 2/3": a 96pt glass ring with a 72pt white disc. The disc
 * shrinks the moment a finger lands (not on release) and springs back as the
 * photo is taken.
 */
export function ShutterButton({ onPress, disabled }: { onPress: () => void; disabled?: boolean }) {
  const scale = useSharedValue(1);
  const disc = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Scan page"
      disabled={disabled}
      hitSlop={12}
      onPressIn={() => {
        scale.set(animate(0.86, 'press'));
      }}
      onPressOut={() => {
        scale.set(animate(1, 'bouncy'));
      }}
      onPress={onPress}
      style={styles.ring}>
      <GlassSurface radius={48} interactive style={StyleSheet.absoluteFill} />
      <View style={styles.center} pointerEvents="none">
        <Animated.View style={[styles.disc, disabled && styles.discDisabled, disc]} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  ring: { width: 96, height: 96 },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  disc: { width: 72, height: 72, borderRadius: 36, backgroundColor: '#fff' },
  discDisabled: { opacity: 0.5 },
});

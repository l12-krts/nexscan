import type { ReactNode } from 'react';
import { Pressable as RNPressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { animate } from '@/lib/motion';

/**
 * Feedback on touch-down (not release), and the return is interruptible:
 * pressing again mid-rebound starts from the current scale.
 */
export function PressableScale({
  children,
  style,
  containerStyle,
  pressedScale = 0.94,
  hitSlop = 8,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Style for the outer touch target (flex sizing in rows/grids). */
  containerStyle?: StyleProp<ViewStyle>;
  pressedScale?: number;
}) {
  const scale = useSharedValue(1);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return (
    <RNPressable
      {...rest}
      hitSlop={hitSlop}
      style={containerStyle}
      onPressIn={(e) => {
        scale.set(animate(pressedScale, 'press'));
        rest.onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.set(animate(1, 'bouncy'));
        rest.onPressOut?.(e);
      }}>
      <Animated.View style={[style, a]}>{children}</Animated.View>
    </RNPressable>
  );
}

import {
  Easing,
  ReduceMotion,
  withSpring,
  withTiming,
  type WithSpringConfig,
  type WithTimingConfig,
} from 'react-native-reanimated';

import { isIOS } from '@/theme/tokens';

/**
 * One motion vocabulary, two platform dialects.
 *
 * iOS: springs, so every animation starts from the live on-screen value,
 * keeps velocity when interrupted, and settles physically. Critically damped
 * by default; a little bounce only where a gesture carried momentum.
 *
 * Android: Material "emphasized decelerate" ease-outs, fast to start and
 * gentle to land.
 *
 * Both honour the system Reduce Motion setting (Reanimated swaps the
 * animation for an instant change).
 */
export type MotionKind = 'standard' | 'snappy' | 'gentle' | 'bouncy' | 'press' | 'track';

const springs: Record<MotionKind, WithSpringConfig> = {
  standard: { duration: 450, dampingRatio: 1 },
  snappy: { duration: 320, dampingRatio: 1 },
  gentle: { duration: 600, dampingRatio: 1 },
  bouncy: { duration: 500, dampingRatio: 0.78 },
  press: { duration: 220, dampingRatio: 1 },
  // glide between 5 Hz outline updates, arriving just before the next one
  track: { duration: 260, dampingRatio: 1 },
};

const emphasizedDecelerate = Easing.bezier(0.05, 0.7, 0.1, 1);
const standardDecelerate = Easing.bezier(0, 0, 0, 1);

const timings: Record<MotionKind, WithTimingConfig> = {
  standard: { duration: 350, easing: emphasizedDecelerate },
  snappy: { duration: 220, easing: standardDecelerate },
  gentle: { duration: 450, easing: emphasizedDecelerate },
  bouncy: { duration: 400, easing: emphasizedDecelerate },
  press: { duration: 120, easing: standardDecelerate },
  track: { duration: 200, easing: Easing.bezier(0.25, 0.1, 0.25, 1) },
};

/**
 * Note: a completion `callback` runs on the UI thread, so it must be a
 * worklet. Mark it with a 'worklet' directive (the Babel plugin only does
 * this automatically for callbacks passed straight to withSpring/withTiming),
 * and hop back to JS with scheduleOnRN.
 */
export function animate(
  toValue: number,
  kind: MotionKind = 'standard',
  callback?: (finished?: boolean) => void,
  velocity?: number
) {
  'worklet';
  if (isIOS) {
    return withSpring(toValue, { ...springs[kind], velocity, reduceMotion: ReduceMotion.System }, callback);
  }
  return withTiming(toValue, { ...timings[kind], reduceMotion: ReduceMotion.System }, callback);
}

/** Layout-animation builders (entering/exiting/layout) in the same dialect. */
export function layoutSpring<T extends { springify: () => any; duration: (ms: number) => any }>(builder: T) {
  if (isIOS) return builder.springify().dampingRatio(1).duration(450).reduceMotion(ReduceMotion.System);
  return builder.duration(320).easing(emphasizedDecelerate).reduceMotion(ReduceMotion.System);
}

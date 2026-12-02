import { Image } from 'expo-image';
import { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { boundaryPath, type Rect } from '@/lib/geometry';
import { haptic } from '@/lib/haptics';
import { animate } from '@/lib/motion';
import type { Boundary, NormPoint } from 'nexscan-native';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const HANDLE = 46;
const LOUPE = 116;
const ZOOM = 2.6;

/**
 * Corner editor over the original photo. Handles track the finger 1:1 on
 * the UI thread; a loupe magnifies what's under the finger (which would
 * otherwise hide the very corner being placed). On release the edges are
 * re-fitted natively, so curved paper keeps its curved outline.
 */
export function CropView({
  uri,
  imageRect,
  canvas,
  boundary,
  accent,
  onCorners,
}: {
  uri: string;
  imageRect: Rect;
  canvas: { width: number; height: number };
  boundary: Boundary;
  accent: string;
  onCorners: (corners: NormPoint[]) => void;
}) {
  const xs = [useSharedValue(0), useSharedValue(0), useSharedValue(0), useSharedValue(0)];
  const ys = [useSharedValue(0), useSharedValue(0), useSharedValue(0), useSharedValue(0)];
  const active = useSharedValue(-1);
  const dragging = useSharedValue(0);

  useEffect(() => {
    if (active.get() >= 0) return;
    boundary.corners.forEach(([x, y], i) => {
      xs[i].set(x);
      ys[i].set(y);
    });
    // The re-fitted (possibly curved) outline has arrived: cross-fade to it.
    dragging.set(animate(0, 'snappy'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundary]);

  const R = imageRect;
  const curved = useMemo(() => boundaryPath(boundary, R), [boundary, R]);

  const quadProps = useAnimatedProps(() => {
    const p = (i: number) => `${R.x + xs[i].get() * R.width},${R.y + ys[i].get() * R.height}`;
    return { d: `M${p(0)}L${p(1)}L${p(2)}L${p(3)}Z`, opacity: dragging.get() };
  });
  const maskProps = useAnimatedProps(() => {
    const p = (i: number) => `${R.x + xs[i].get() * R.width},${R.y + ys[i].get() * R.height}`;
    return { d: `M0,0H${canvas.width}V${canvas.height}H0Z M${p(0)}L${p(1)}L${p(2)}L${p(3)}Z` };
  });
  const curvedProps = useAnimatedProps(() => ({ opacity: 1 - dragging.get() }));

  // Loupe sits in the corner away from the finger.
  const loupeStyle = useAnimatedStyle(() => {
    const i = active.get();
    const show = i >= 0 ? 1 : 0;
    const left = i >= 0 && xs[i].get() < 0.5 ? canvas.width - LOUPE - 16 : 16;
    return { opacity: animate(show, 'snappy'), transform: [{ scale: animate(show ? 1 : 0.8, 'snappy') }], left, top: 16 };
  });
  const loupeImage = useAnimatedStyle(() => {
    const i = Math.max(0, active.get());
    return {
      transform: [
        { translateX: LOUPE / 2 - xs[i].get() * R.width * ZOOM },
        { translateY: LOUPE / 2 - ys[i].get() * R.height * ZOOM },
      ],
    };
  });

  return (
    <View style={StyleSheet.absoluteFill}>
      <Image source={{ uri }} style={[styles.abs, { left: R.x, top: R.y, width: R.width, height: R.height }]} contentFit="fill" />
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
        <AnimatedPath animatedProps={maskProps} fill="rgba(0,0,0,0.55)" fillRule="evenodd" />
        <AnimatedPath animatedProps={curvedProps} d={curved} fill="none" stroke={accent} strokeWidth={2.5} strokeLinejoin="round" />
        <AnimatedPath animatedProps={quadProps} fill="none" stroke={accent} strokeWidth={2.5} strokeLinejoin="round" />
      </Svg>
      {[0, 1, 2, 3].map((i) => (
        <Handle key={i} i={i} xs={xs} ys={ys} R={R} active={active} dragging={dragging} accent={accent} onEnd={onCorners} />
      ))}
      <Animated.View pointerEvents="none" style={[styles.loupe, loupeStyle]}>
        <Animated.View style={[{ width: R.width * ZOOM, height: R.height * ZOOM }, loupeImage]}>
          <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="fill" />
        </Animated.View>
        <View style={[styles.crossH, { backgroundColor: accent }]} />
        <View style={[styles.crossV, { backgroundColor: accent }]} />
      </Animated.View>
    </View>
  );
}

function Handle({
  i,
  xs,
  ys,
  R,
  active,
  dragging,
  accent,
  onEnd,
}: {
  i: number;
  xs: SharedValue<number>[];
  ys: SharedValue<number>[];
  R: Rect;
  active: SharedValue<number>;
  dragging: SharedValue<number>;
  accent: string;
  onEnd: (c: NormPoint[]) => void;
}) {
  const sx = useSharedValue(0);
  const sy = useSharedValue(0);
  const grow = useDerivedValue(() => (active.get() === i ? 1 : 0));

  const pan = Gesture.Pan()
    .minDistance(0)
    .onBegin(() => {
      active.set(i);
      sx.set(xs[i].get());
      sy.set(ys[i].get());
      dragging.set(animate(1, 'snappy'));
      scheduleOnRN(haptic.snap);
    })
    .onUpdate((e) => {
      xs[i].set(Math.min(1, Math.max(0, sx.get() + e.translationX / R.width)));
      ys[i].set(Math.min(1, Math.max(0, sy.get() + e.translationY / R.height)));
    })
    .onFinalize(() => {
      if (active.get() !== i) return;
      active.set(-1);
      const corners: NormPoint[] = [0, 1, 2, 3].map((k) => [xs[k].get(), ys[k].get()] as NormPoint);
      scheduleOnRN(onEnd, corners);
    });

  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: R.x + xs[i].get() * R.width - HANDLE / 2 },
      { translateY: R.y + ys[i].get() * R.height - HANDLE / 2 },
      { scale: animate(grow.get() ? 1.25 : 1, 'snappy') },
    ],
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.handle, style]} hitSlop={10} accessibilityLabel={`Corner ${i + 1}`}>
        <View style={[styles.handleRing, { borderColor: '#fff', backgroundColor: `${accent}55` }]} />
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  abs: { position: 'absolute' },
  handle: { position: 'absolute', left: 0, top: 0, width: HANDLE, height: HANDLE, alignItems: 'center', justifyContent: 'center' },
  handleRing: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2.5,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  loupe: {
    position: 'absolute',
    width: LOUPE,
    height: LOUPE,
    borderRadius: LOUPE / 2,
    overflow: 'hidden',
    borderWidth: 3,
    borderColor: '#fff',
    backgroundColor: '#000',
  },
  crossH: { position: 'absolute', left: LOUPE / 2 - 9, top: LOUPE / 2 - 1, width: 18, height: 2 },
  crossV: { position: 'absolute', left: LOUPE / 2 - 1, top: LOUPE / 2 - 9, width: 2, height: 18 },
});

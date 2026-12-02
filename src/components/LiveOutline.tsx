import { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { useAnimatedProps, useSharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { coverRect } from '@/lib/geometry';
import { animate } from '@/lib/motion';
import type { LiveDocumentEvent } from 'nexscan-native';

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * The live page outline over the camera preview. Each corner is its own
 * animated value: new detections re-target it from wherever it is, so the
 * outline glides between frames instead of jumping, and never lags behind a
 * queue of old positions.
 */
export function LiveOutline({
  doc,
  width,
  height,
  color,
}: {
  doc: LiveDocumentEvent | null;
  width: number;
  height: number;
  color: string;
}) {
  const xs = [useSharedValue(0), useSharedValue(0), useSharedValue(0), useSharedValue(0)];
  const ys = [useSharedValue(0), useSharedValue(0), useSharedValue(0), useSharedValue(0)];
  const opacity = useSharedValue(0);
  const visible = useSharedValue(false);

  useEffect(() => {
    if (!doc || !doc.found || !width || !height) {
      opacity.set(animate(0, 'snappy'));
      visible.set(false);
      return;
    }
    const r = coverRect(doc.frameWidth, doc.frameHeight, width, height);
    doc.corners.forEach(([x, y], i) => {
      const tx = r.x + x * r.width;
      const ty = r.y + y * r.height;
      if (!visible.get()) {
        // First sighting: appear in place, don't fly in from the origin.
        xs[i].set(tx);
        ys[i].set(ty);
      } else {
        xs[i].set(animate(tx, 'snappy'));
        ys[i].set(animate(ty, 'snappy'));
      }
    });
    visible.set(true);
    opacity.set(animate(1, 'snappy'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, width, height]);

  const props = useAnimatedProps(() => ({
    d: `M${xs[0].get()},${ys[0].get()}L${xs[1].get()},${ys[1].get()}L${xs[2].get()},${ys[2].get()}L${xs[3].get()},${ys[3].get()}Z`,
    opacity: opacity.get(),
  }));

  return (
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
      <AnimatedPath
        animatedProps={props}
        fill={color}
        fillOpacity={0.16}
        stroke={color}
        strokeWidth={3}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

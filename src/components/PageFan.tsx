import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptic } from '@/lib/haptics';
import { animate } from '@/lib/motion';
import { movePage, type Page, type Scan } from '@/lib/store';
import { isIOS } from '@/theme/tokens';

import { PageThumb } from './PageThumb';

const SIZE = 128;
const STEP = 80; // Figma: 128pt cards with -48pt spacing
const PAD = 12;

/**
 * Figma "Frame 10": the scan's pages fanned out with overlap. Tap a page to
 * edit it; press and hold, then drag sideways to reorder. The lifted card
 * follows the finger 1:1, neighbours slide to make room, and on release
 * the card is handed to a spring with the finger's velocity.
 */
export function PageFan({ scan }: { scan: Scan }) {
  const ids = useMemo(() => scan.pages.map((p) => p.id), [scan.pages]);
  // While a card is lifted, the provisional order lives here; otherwise the scan's order.
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const order = dragOrder ?? ids;

  const width = SIZE + STEP * Math.max(0, order.length - 1) + PAD * 2;
  return (
    <ScrollView
      horizontal
      scrollEnabled={!dragging}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}
      style={styles.scroller}>
      <View style={{ width, height: SIZE + 24 }}>
        {scan.pages.map((page) => (
          <FanCard
            key={page.id}
            page={page}
            scanId={scan.id}
            slot={order.indexOf(page.id)}
            count={order.length}
            lifted={dragging === page.id}
            onLift={() => {
              setDragging(page.id);
              setDragOrder(ids);
            }}
            onMoveTo={(slot) => {
              setDragOrder((prev) => {
                const o = prev ?? ids;
                const from = o.indexOf(page.id);
                if (from === slot || from < 0) return o;
                const next = [...o];
                next.splice(from, 1);
                next.splice(slot, 0, page.id);
                return next;
              });
            }}
            onDrop={() => {
              const from = ids.indexOf(page.id);
              const to = (dragOrder ?? ids).indexOf(page.id);
              if (from !== to && to >= 0) movePage(scan.id, from, to);
              setDragOrder(null);
              setDragging(null);
            }}
          />
        ))}
      </View>
    </ScrollView>
  );
}

function FanCard({
  page,
  scanId,
  slot,
  count,
  lifted,
  onLift,
  onMoveTo,
  onDrop,
}: {
  page: Page;
  scanId: string;
  slot: number;
  count: number;
  lifted: boolean;
  onLift: () => void;
  onMoveTo: (slot: number) => void;
  onDrop: () => void;
}) {
  const x = useSharedValue(PAD + slot * STEP);
  const lift = useSharedValue(0);
  const dragX = useSharedValue(0);
  const startX = useSharedValue(0);
  const active = useSharedValue(false);
  const lastSlot = useSharedValue(slot);

  useEffect(() => {
    lastSlot.set(slot);
    if (!active.get()) x.set(animate(PAD + slot * STEP, 'standard'));
  }, [slot, x, active, lastSlot]);

  const pan = Gesture.Pan()
    .activateAfterLongPress(260)
    .onStart(() => {
      active.set(true);
      startX.set(x.get());
      dragX.set(x.get());
      lift.set(animate(1, 'snappy'));
      scheduleOnRN(haptic.lift);
      scheduleOnRN(onLift);
    })
    .onUpdate((e) => {
      dragX.set(startX.get() + e.translationX);
      const s = Math.max(0, Math.min(count - 1, Math.round((dragX.get() - PAD) / STEP)));
      if (s !== lastSlot.get()) {
        lastSlot.set(s);
        scheduleOnRN(haptic.tap);
        scheduleOnRN(onMoveTo, s);
      }
    })
    .onFinalize((e, success) => {
      if (!active.get()) return;
      active.set(false);
      x.set(dragX.get());
      x.set(animate(PAD + lastSlot.get() * STEP, 'bouncy', undefined, success ? e.velocityX : 0));
      lift.set(animate(0, 'standard'));
      scheduleOnRN(onDrop);
    });

  const style = useAnimatedStyle(() => ({
    zIndex: active.get() ? 100 : slot,
    transform: [
      { translateX: active.get() ? dragX.get() : x.get() },
      { translateY: -10 * lift.get() },
      { scale: 1 + 0.08 * lift.get() },
    ],
    shadowOpacity: 0.25 + 0.2 * lift.get(),
    shadowRadius: 4 + 14 * lift.get(),
    elevation: 2 + 10 * lift.get(),
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.card, style]} accessibilityState={{ selected: lifted }}>
        <PageThumb
          page={page}
          size={SIZE}
          onPress={() => router.push({ pathname: '/editor', params: { scanId, pageId: page.id } })}
        />
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  scroller: { flexGrow: 0 },
  card: {
    position: 'absolute',
    top: 12,
    left: 0,
    borderRadius: 36,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: isIOS ? 4 : 2 },
  },
});

import { router } from 'expo-router';
import { useEffect, useRef, type ComponentRef } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { LinearTransition, ZoomIn, ZoomOut } from 'react-native-reanimated';

import { haptic } from '@/lib/haptics';
import { layoutSpring } from '@/lib/motion';
import { removePage, type Scan } from '@/lib/store';

import { GlassIconButton } from './GlassButton';
import { PageThumb } from './PageThumb';

const TILE_RADIUS = 36;
const CLOSE = 36;

/**
 * Figma "Pages Scanned": 128pt tiles inside the preview, 12pt from its
 * edges, 6pt apart, each with a small glass × to drop the page.
 */
export function ThumbnailStrip({ scan }: { scan: Scan }) {
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const count = scan.pages.length;
  const last = useRef(count);
  useEffect(() => {
    if (count > last.current) scroller.current?.scrollToEnd({ animated: true });
    last.current = count;
  }, [count]);

  return (
    <ScrollView
      ref={scroller}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      style={styles.strip}>
      {scan.pages.map((page) => (
        <Animated.View
          key={page.id}
          entering={layoutSpring(ZoomIn.withInitialValues({ transform: [{ scale: 0.6 }] }))}
          exiting={layoutSpring(ZoomOut)}
          layout={layoutSpring(LinearTransition)}>
          <PageThumb
            page={page}
            size={128}
            onPress={() => router.push({ pathname: '/editor', params: { scanId: scan.id, pageId: page.id } })}>
            <View style={styles.close} pointerEvents="box-none">
              <GlassIconButton
                icon="close"
                size={CLOSE}
                iconSize={14}
                tone="light"
                color="#000"
                accessibilityLabel="Remove page"
                onPress={() => {
                  haptic.snap();
                  removePage(scan.id, page.id);
                }}
              />
            </View>
          </PageThumb>
        </Animated.View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  strip: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  row: { padding: 12, gap: 6 },
  // Concentric with the tile's corner: inset = tile radius − button radius.
  close: { position: 'absolute', top: TILE_RADIUS - CLOSE / 2, right: TILE_RADIUS - CLOSE / 2 },
});

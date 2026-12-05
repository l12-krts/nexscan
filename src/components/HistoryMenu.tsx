import { Image } from 'expo-image';
import { router } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { haptic } from '@/lib/haptics';
import { useScans } from '@/lib/store';
import { palette, smooth } from '@/theme/tokens';

import { AppText } from './AppText';
import { Icon } from './Icon';
import { PressableScale } from './Pressable';

const C = palette.dark;
export const MENU_HEIGHT = 186;
const CARD_W = 84;
const CARD_H = 108;
const CARD_R = 16;

/**
 * Recent scans, revealed under the wordmark. Items rise into place as the
 * camera slides down, so they read as having been underneath all along.
 */
export function HistoryMenu({ open, onNavigate }: { open: SharedValue<number>; onNavigate: () => void }) {
  const { scans } = useScans();
  const recent = scans.filter((s) => s.pages.length > 0).slice(0, 12);

  const reveal = useAnimatedStyle(() => {
    const p = Math.min(1, open.get() / MENU_HEIGHT);
    return {
      opacity: interpolate(p, [0.15, 0.85], [0, 1], 'clamp'),
      transform: [{ translateY: interpolate(p, [0, 1], [-18, 0], 'clamp') }, { scale: interpolate(p, [0, 1], [0.97, 1], 'clamp') }],
    };
  });

  const go = (path: Parameters<typeof router.push>[0]) => {
    haptic.tap();
    onNavigate();
    router.push(path);
  };

  return (
    <Animated.View style={[styles.wrap, reveal]}>
      <View style={styles.titleRow}>
        <AppText variant="headline" forceDark>
          Recent Scans
        </AppText>
        <PressableScale onPress={() => go('/recents')} style={styles.all} accessibilityRole="button">
          <AppText variant="callout" tone="accent" forceDark>
            See All
          </AppText>
          <Icon name="arrowRight" size={14} color={C.accent} />
        </PressableScale>
      </View>
      {recent.length === 0 ? (
        <View style={styles.empty}>
          <AppText variant="callout" tone="secondary" forceDark>
            Scans you make appear here.
          </AppText>
        </View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {recent.map((s) => {
            const first = s.pages[0];
            return (
              <PressableScale
                key={s.id}
                pressedScale={0.95}
                accessibilityRole="button"
                accessibilityLabel={`${s.title}, ${s.pages.length} pages`}
                onPress={() => go({ pathname: '/scan/[id]', params: { id: s.id } })}
                style={styles.card}>
                <View style={[styles.thumb, smooth]}>
                  <Image
                    source={{ uri: first.pageUri ?? first.source.uri }}
                    recyclingKey={`${first.id}-${first.version}`}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                  />
                  <View style={[styles.count, smooth]}>
                    <AppText variant="caption" color="#fff">
                      {s.pages.length}
                    </AppText>
                  </View>
                </View>
                <AppText variant="caption" forceDark numberOfLines={1} style={styles.cardTitle}>
                  {s.title}
                </AppText>
              </PressableScale>
            );
          })}
        </ScrollView>
      )}
    </Animated.View>
  );
}

// Count badge sits concentric with the card corner: inset = card radius − badge radius.
const BADGE = 20;
const BADGE_INSET = CARD_R - BADGE / 2;

const styles = StyleSheet.create({
  wrap: { height: MENU_HEIGHT, paddingTop: 6, gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20 },
  all: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 },
  row: { paddingHorizontal: 16, gap: 10 },
  card: { width: CARD_W },
  thumb: { width: CARD_W, height: CARD_H, borderRadius: CARD_R, overflow: 'hidden', backgroundColor: C.surfaceRaised },
  count: {
    position: 'absolute',
    right: BADGE_INSET,
    bottom: BADGE_INSET,
    minWidth: BADGE,
    height: BADGE,
    borderRadius: BADGE / 2,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  cardTitle: { marginTop: 6 },
  empty: { height: CARD_H, alignItems: 'center', justifyContent: 'center' },
});

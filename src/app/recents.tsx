import { Image } from 'expo-image';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Alert, FlatList, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { GlassIconButton } from '@/components/GlassButton';
import { Icon } from '@/components/Icon';
import { PressableScale } from '@/components/Pressable';
import { ScannerGlyph } from '@/components/ScannerGlyph';
import { haptic } from '@/lib/haptics';
import { layoutSpring } from '@/lib/motion';
import { deleteScan, useScans, type Scan } from '@/lib/store';
import { radius, smooth } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';

/** Recents: every saved scan, newest first. Long-press a scan to delete it. */
export default function RecentsScreen() {
  const { scans } = useScans();
  const { colors, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const visible = scans.filter((s) => s.pages.length > 0);
  const gap = 12;
  const pad = 16;
  const col = (width - pad * 2 - gap) / 2;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
        <GlassIconButton
          icon="back"
          accessibilityLabel="Back to camera"
          color={colors.text}
          tone={dark ? 'neutral' : 'light'}
          onPress={() => router.back()}
        />
        <AppText variant="title" accessibilityRole="header">
          Recents
        </AppText>
        <View style={{ width: 44 }} />
      </View>
      <FlatList
        data={visible}
        keyExtractor={(s) => s.id}
        numColumns={2}
        columnWrapperStyle={{ gap }}
        contentContainerStyle={{ padding: pad, gap, paddingBottom: insets.bottom + 24, flexGrow: 1 }}
        ListEmptyComponent={<Empty />}
        renderItem={({ item, index }) => <ScanCard scan={item} width={col} index={index} />}
      />
    </View>
  );
}

function ScanCard({ scan, width, index }: { scan: Scan; width: number; index: number }) {
  const { colors } = useTheme();
  const first = scan.pages[0];
  const date = new Date(scan.updatedAt);
  return (
    <Animated.View entering={layoutSpring(FadeIn.delay(Math.min(index, 8) * 35))} layout={layoutSpring(LinearTransition)}>
      <PressableScale
        pressedScale={0.97}
        accessibilityRole="button"
        accessibilityLabel={`${scan.title}, ${scan.pages.length} pages`}
        onPress={() => router.push({ pathname: '/scan/[id]', params: { id: scan.id } })}
        onLongPress={() => {
          haptic.lift();
          Alert.alert(scan.title, undefined, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete Scan', style: 'destructive', onPress: () => deleteScan(scan.id) },
          ]);
        }}
        style={{ width }}>
        <View style={[styles.thumb, smooth, { height: width * 1.25, backgroundColor: colors.surface }]}>
          {first && (
            <Image
              source={{ uri: first.pageUri ?? first.source.uri }}
              recyclingKey={`${first.id}-${first.version}`}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              transition={150}
            />
          )}
          <View style={[styles.badge, smooth]}>
            <Icon name="doc" size={12} color="#fff" />
            <AppText variant="caption" color="#fff">
              {scan.pages.length}
            </AppText>
          </View>
        </View>
        <AppText variant="callout" numberOfLines={1} style={styles.cardTitle}>
          {scan.title}
        </AppText>
        <AppText variant="caption" tone="tertiary">
          {date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
        </AppText>
      </PressableScale>
    </Animated.View>
  );
}

function Empty() {
  const { colors } = useTheme();
  return (
    <View style={styles.empty}>
      <ScannerGlyph size={72} color={colors.textTertiary} />
      <AppText variant="headline">No scans yet</AppText>
      <AppText variant="callout" tone="secondary" style={{ textAlign: 'center' }}>
        Scanned documents appear here so you can edit and export them again.
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  thumb: { borderRadius: radius.card, overflow: 'hidden' },
  // Concentric with the card corner: inset = card radius − badge radius.
  badge: {
    position: 'absolute',
    right: radius.card - 11,
    bottom: radius.card - 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  cardTitle: { marginTop: 8 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 40 },
});

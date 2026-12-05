import { Image } from 'expo-image';
import { useRef, type ComponentRef } from 'react';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import type { Page } from '@/lib/store';
import { setEditorOrigin } from '@/lib/transition';
import { radius as R, smooth } from '@/theme/tokens';

import { GlassBackdrop } from './GlassTarget';
import { Icon } from './Icon';
import { PressableScale } from './Pressable';

/** A page tile: finished page when ready, the raw photo with a spinner while processing. */
export function PageThumb({
  page,
  size,
  radius = R.thumb,
  onPress,
  style,
  children,
}: {
  page: Page;
  size: number;
  radius?: number;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const ready = page.status === 'ready' && page.pageUri;
  return (
    <PressableScale
      pressedScale={0.96}
      accessibilityRole="button"
      accessibilityLabel="Edit page"
      onPress={() => {
        ref.current?.measureInWindow((x: number, y: number, width: number, height: number) => {
          setEditorOrigin({ x, y, width, height }, radius);
          onPress?.();
        });
      }}
      style={style}>
      <View ref={ref} collapsable={false} style={[styles.tile, { width: size, height: size, borderRadius: radius }, smooth]}>
        {/* The page is the backdrop that glass controls on the tile blur. */}
        <GlassBackdrop
          style={StyleSheet.absoluteFill}
          overlay={
            <>
              {page.status === 'processing' && (
                <View style={[StyleSheet.absoluteFill, styles.busy]}>
                  <ActivityIndicator color="#fff" />
                </View>
              )}
              {page.status === 'error' && (
                <View style={[StyleSheet.absoluteFill, styles.busy]}>
                  <Icon name="warning" color="#FFD15C" size={22} />
                </View>
              )}
              {children}
            </>
          }>
          <Image
            source={{ uri: ready ? page.pageUri : page.source.uri }}
            recyclingKey={`${page.id}-${page.version}`}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={180}
          />
        </GlassBackdrop>
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  tile: { overflow: 'hidden', backgroundColor: '#3A3A3C' },
  busy: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
});

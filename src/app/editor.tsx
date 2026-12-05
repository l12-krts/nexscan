import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, Dimensions, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { AppText } from '@/components/AppText';
import { ColorTools } from '@/components/editor/ColorTools';
import { CropView } from '@/components/editor/CropView';
import { Icon } from '@/components/Icon';
import { Segmented } from '@/components/native/Segmented';
import { PressableScale } from '@/components/Pressable';
import { boundaryFromCorners, containRect, isValidQuad, rotateBoundaryCW, type Rect } from '@/lib/geometry';
import { haptic } from '@/lib/haptics';
import { animate } from '@/lib/motion';
import { previewColor, queueRender } from '@/lib/pipeline';
import { updatePage, useScan, type ColorSettings } from '@/lib/store';
import { getEditorOrigin } from '@/lib/transition';
import { palette, smooth } from '@/theme/tokens';
import {
  detectDocumentAsync,
  flattenPageAsync,
  fullFrameBoundary,
  refineBoundaryAsync,
  type Boundary,
  type NormPoint,
} from 'nexscan-native';
import { RouteError } from '@/components/RouteError';

const C = palette.dark;
const goBack = () => router.back();
type Tab = 'crop' | 'color';

/**
 * Page editor. Opens by growing the tapped thumbnail into the page (the
 * thumbnail *becomes* the page rather than a new screen appearing), and
 * closes by shrinking back into it. Crop works on the original photo;
 * Colour previews on a downscaled flattened copy so sliders feel live.
 */
export default function EditorScreen() {
  const { scanId, pageId } = useLocalSearchParams<{ scanId: string; pageId: string }>();
  const scan = useScan(scanId);
  const page = scan?.pages.find((p) => p.id === pageId);
  const insets = useSafeAreaInsets();

  const [tab, setTab] = useState<Tab>('color');
  const [boundary, setBoundary] = useState<Boundary | undefined>(page?.boundary);
  const [color, setColor] = useState<ColorSettings | undefined>(page?.color);
  const [canvas, setCanvas] = useState<Rect | null>(null);
  const [settled, setSettled] = useState(false);
  const [previewUri, setPreviewUri] = useState<string | undefined>(page?.pageUri);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [workingFlat, setWorkingFlat] = useState<{ uri: string; aspect: number; boundary: Boundary } | null>(null);
  const [refining, setRefining] = useState(false);
  const [closing, setClosing] = useState(false);
  const [origin] = useState(getEditorOrigin);
  const [queue] = useState(() => new PreviewQueue(setPreviewUri, setPreviewBusy));

  const boundaryChanged = !!page && boundary !== page.boundary;
  const colorChanged = !!page && JSON.stringify(color) !== JSON.stringify(page.color);

  // ------------------------------------------------------------------
  // Hero transition

  const progress = useSharedValue(0);
  const screen = Dimensions.get('window');
  const pageAspect =
    workingFlat?.aspect ?? (page?.flatSize ? page.flatSize.width / page.flatSize.height : 0.707);
  const pageRect = canvas
    ? containRect(pageAspect, 1, canvas.width - 32, canvas.height - 32, canvas.x + 16, canvas.y + 16)
    : null;
  const from: Rect = origin?.rect ?? {
    x: screen.width * 0.1,
    y: screen.height * 0.3,
    width: screen.width * 0.8,
    height: screen.height * 0.4,
  };
  const fromRadius = origin?.radius ?? 24;

  const close = () => {
    if (closing) return;
    setClosing(true);
    setSettled(false);
    progress.set(
      animate(0, 'standard', (finished) => {
        'worklet';
        if (finished) scheduleOnRN(goBack);
      })
    );
  };

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => sub.remove();
  });

  const heroStyle = useAnimatedStyle(() => {
    const to = pageRect ?? from;
    const p = progress.get();
    return {
      left: interpolate(p, [0, 1], [from.x, to.x]),
      top: interpolate(p, [0, 1], [from.y, to.y]),
      width: interpolate(p, [0, 1], [from.width, to.width]),
      height: interpolate(p, [0, 1], [from.height, to.height]),
      borderRadius: interpolate(p, [0, 1], [fromRadius, 6]),
    };
  });
  const backdrop = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const chrome = useAnimatedStyle(() => ({
    opacity: interpolate(progress.get(), [0.35, 1], [0, 1], 'clamp'),
    transform: [{ translateY: interpolate(progress.get(), [0, 1], [24, 0]) }],
  }));
  const chromeTop = useAnimatedStyle(() => ({
    opacity: interpolate(progress.get(), [0.35, 1], [0, 1], 'clamp'),
    transform: [{ translateY: interpolate(progress.get(), [0, 1], [-16, 0]) }],
  }));

  if (!page || !boundary || !color) {
    return null;
  }

  // The page area is whatever the top bar and tools leave (their heights differ
  // by platform and tab), so it is measured rather than assumed.
  const onCanvasLayout = (e: LayoutChangeEvent) => {
    const { x, y, width, height } = e.nativeEvent.layout;
    const first = !canvas;
    setCanvas({ x, y, width, height });
    if (!first) return;
    // Grow from the thumbnail once we know where the page will rest.
    progress.set(
      animate(1, 'gentle', (finished) => {
        'worklet';
        if (finished) scheduleOnRN(setSettled, true);
      })
    );
  };

  const sourceRect = canvas
    ? containRect(page.source.width, page.source.height, canvas.width - 40, canvas.height - 40, 20, 20)
    : null;

  const onCorners = async (corners: NormPoint[]) => {
    if (!isValidQuad(corners)) {
      haptic.warning();
      setBoundary({ ...boundary });
      return;
    }
    const straight = boundaryFromCorners(corners, boundary);
    setBoundary(straight);
    setRefining(true);
    try {
      const fitted = await refineBoundaryAsync(page.source.uri, corners);
      if (fitted.found) setBoundary({ ...fitted, corners: straight.corners });
    } catch {
    } finally {
      setRefining(false);
    }
  };

  const done = () => {
    haptic.success();
    if (boundaryChanged || colorChanged) {
      updatePage(scanId, page.id, { boundary, color });
      void queueRender(scanId, page.id, { flatten: boundaryChanged });
    }
    close();
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdrop]} />

      <Animated.View style={[styles.topBar, { paddingTop: insets.top + 8 }, chromeTop]}>
        <PressableScale onPress={close} style={styles.textButton} accessibilityRole="button">
          <AppText variant="label" forceDark>
            Cancel
          </AppText>
        </PressableScale>
        <AppText variant="headline" forceDark>
          {scan && scan.pages.length > 1 ? `Page ${scan.pages.indexOf(page) + 1} of ${scan.pages.length}` : 'Edit Page'}
        </AppText>
        <PressableScale onPress={done} style={[styles.doneButton, smooth]} accessibilityRole="button">
          <AppText variant="label" tone="onAccent" forceDark>
            Done
          </AppText>
        </PressableScale>
      </Animated.View>

      <View style={styles.canvas} onLayout={onCanvasLayout}>
        {settled && canvas && tab === 'crop' && sourceRect && (
          <CropView
            uri={page.source.uri}
            imageRect={sourceRect}
            canvas={canvas}
            boundary={boundary}
            accent={C.accent}
            onCorners={onCorners}
          />
        )}
        {settled && tab === 'crop' && refining && (
          <View style={styles.refining} pointerEvents="none">
            <ActivityIndicator color="#fff" size="small" />
          </View>
        )}
      </View>

      {/* The page itself: hero during transitions, the colour preview at rest. */}
      {(tab === 'color' || !settled) && (
        <Animated.View style={[styles.hero, heroStyle, smooth]} pointerEvents="none">
          <Image
            source={{ uri: previewUri ?? page.pageUri ?? page.source.uri }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={0}
          />
          {previewBusy && settled && (
            <View style={styles.previewBusy}>
              <ActivityIndicator color="#fff" size="small" />
            </View>
          )}
        </Animated.View>
      )}

      <Animated.View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 16) + 8 }, chrome]}>
        <Segmented
          dark
          value={tab}
          options={[
            { value: 'crop', label: 'Crop' },
            { value: 'color', label: 'Color' },
          ]}
          onChange={(t) => {
            setTab(t);
            if (t === 'color' && boundaryChanged && workingFlat?.boundary !== boundary) {
              setPreviewBusy(true);
              flattenPageAsync(page.source.uri, boundary, { focalPx: page.source.focalPx, maxSide: 1600 })
                .then((r) => {
                  setWorkingFlat({ uri: r.uri, aspect: r.width / r.height, boundary });
                  queue.request(r.uri, color);
                })
                .catch(() => setPreviewBusy(false));
            }
          }}
        />
        {tab === 'crop' ? (
          <View style={styles.cropTools}>
            <ToolButton
              icon="wand"
              label="Auto"
              onPress={async () => {
                haptic.tap();
                setRefining(true);
                try {
                  const det = await detectDocumentAsync(page.source.uri);
                  if (det.boundary.found) setBoundary(det.boundary);
                  else haptic.warning();
                } finally {
                  setRefining(false);
                }
              }}
            />
            <ToolButton
              icon="crop"
              label="Full Photo"
              onPress={() => {
                haptic.tap();
                setBoundary(fullFrameBoundary(0));
              }}
            />
            <ToolButton
              icon="rotate"
              label="Rotate"
              onPress={() => {
                haptic.tap();
                setBoundary(rotateBoundaryCW(boundary));
              }}
            />
          </View>
        ) : (
          <ColorTools
            color={color}
            onChange={(c) => {
              setColor(c);
              const flat = workingFlat?.uri ?? page.flatUri;
              if (flat) queue.request(flat, c);
            }}
          />
        )}
      </Animated.View>
    </View>
  );
}

/**
 * Colour previews while a slider moves: at most one render in flight, and
 * only the newest request is kept, so the preview keeps up without a backlog.
 */
class PreviewQueue {
  private inFlight = false;
  private next: { flat: string; color: ColorSettings } | null = null;
  constructor(
    private onResult: (uri: string) => void,
    private onBusy: (busy: boolean) => void
  ) {}

  request(flat: string, color: ColorSettings) {
    this.next = { flat, color };
    this.pump();
  }

  private pump() {
    if (this.inFlight || !this.next) return;
    const job = this.next;
    this.next = null;
    this.inFlight = true;
    this.onBusy(true);
    previewColor(job.flat, job.color)
      .then((r) => this.onResult(r.uri))
      .catch(() => {})
      .finally(() => {
        this.inFlight = false;
        if (this.next) this.pump();
        else this.onBusy(false);
      });
  }
}

function ToolButton({ icon, label, onPress }: { icon: 'wand' | 'crop' | 'rotate'; label: string; onPress: () => void }) {
  return (
    <PressableScale onPress={onPress} style={styles.tool} accessibilityRole="button" accessibilityLabel={label}>
      <View style={[styles.toolIcon, smooth]}>
        <Icon name={icon} size={22} color="#fff" />
      </View>
      <AppText variant="caption" tone="secondary" forceDark>
        {label}
      </AppText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  backdrop: { backgroundColor: '#0B0B0C' },
  root: { flex: 1 },
  topBar: {
    zIndex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  textButton: { height: 40, justifyContent: 'center', paddingHorizontal: 6 },
  doneButton: {
    height: 36,
    paddingHorizontal: 18,
    borderRadius: 18,
    backgroundColor: C.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  canvas: { flex: 1 },
  hero: { position: 'absolute', overflow: 'hidden', backgroundColor: '#1C1C1E' },
  previewBusy: { position: 'absolute', right: 10, top: 10 },
  refining: { position: 'absolute', top: 12, alignSelf: 'center' },
  bottom: {
    paddingHorizontal: 20,
    paddingTop: 16,
    gap: 18,
  },
  cropTools: { flexDirection: 'row', justifyContent: 'space-around', paddingTop: 6 },
  tool: { alignItems: 'center', gap: 6, width: 84 },
  toolIcon: {
    width: 52,
    height: 52,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.10)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export { RouteError as ErrorBoundary };

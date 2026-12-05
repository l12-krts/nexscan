import * as ImagePicker from 'expo-image-picker';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { AppText } from '@/components/AppText';
import { GlassIconButton } from '@/components/GlassButton';
import { GlassBackdrop } from '@/components/GlassTarget';
import { HistoryMenu, MENU_HEIGHT } from '@/components/HistoryMenu';
import { Icon } from '@/components/Icon';
import { LiveOutline } from '@/components/LiveOutline';
import { PressableScale } from '@/components/Pressable';
import { ScannerGlyph } from '@/components/ScannerGlyph';
import { ShutterButton } from '@/components/ShutterButton';
import { ThumbnailStrip } from '@/components/ThumbnailStrip';
import { haptic } from '@/lib/haptics';
import { animate } from '@/lib/motion';
import { addPhotoToScan } from '@/lib/pipeline';
import { OutlineStabilizer } from '@/lib/stabilizer';
import { createScan, getScan, useScan } from '@/lib/store';
import { palette, radius, smooth } from '@/theme/tokens';
import {
  NexscanCameraView,
  getCameraPermissionAsync,
  requestCameraPermissionAsync,
  type CameraViewRef,
  type LiveDocumentEvent,
  type PermissionStatus,
} from 'nexscan-native';

const C = palette.dark;

// Controls inside the preview sit concentric with its corners:
// inset = preview corner radius − control radius.
const TOP_BUTTON = 44;
const TOP_INSET = radius.preview - TOP_BUTTON / 2;

/** Where a flick would come to rest (Apple's deceleration projection). */
function project(velocity: number) {
  'worklet';
  const d = 0.998;
  return ((velocity / 1000) * d) / (1 - d);
}

function rubberband(over: number, dimension: number) {
  'worklet';
  const c = 0.55;
  return (over * dimension * c) / (dimension + c * Math.abs(over));
}

export default function CameraScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ scanId?: string }>();
  // Adding pages to an existing scan (from Scan View) or a new one made on first capture.
  const [created, setCreated] = useState<string | undefined>();
  const scanId = params.scanId ?? created;
  const scan = useScan(scanId);
  const camera = useRef<CameraViewRef>(null);
  const [permission, setPermission] = useState<PermissionStatus | null>(null);
  const [focused, setFocused] = useState(true);
  const [torch, setTorch] = useState(false);
  const [doc, setDoc] = useState<LiveDocumentEvent | null>(null);
  const [preview, setPreview] = useState({ width: 0, height: 0 });
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [stabilizer] = useState(() => new OutlineStabilizer());
  const lastFound = useRef<LiveDocumentEvent | null>(null);

  useEffect(() => {
    getCameraPermissionAsync().then(async (s) => {
      setPermission(s === 'undetermined' ? await requestCameraPermissionAsync() : s);
    });
  }, []);

  // Pause the camera while another screen covers it.
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, [])
  );

  const flash = useSharedValue(0);
  const flashStyle = useAnimatedStyle(() => ({ opacity: flash.get() }));

  // ------------------------------------------------------------------
  // History menu under the wordmark

  const open = useSharedValue(0);
  const dragStart = useSharedValue(0);

  const settle = (to: number, velocity = 0) => {
    'worklet';
    open.set(animate(to, to > 0 ? 'bouncy' : 'standard', undefined, velocity));
    scheduleOnRN(setMenuOpen, to > 0);
    scheduleOnRN(haptic.snap);
  };

  const toggleMenu = () => {
    const to = menuOpen ? 0 : MENU_HEIGHT;
    open.set(animate(to, to > 0 ? 'bouncy' : 'standard'));
    setMenuOpen(to > 0);
    haptic.snap();
  };

  const closeMenu = () => {
    open.set(animate(0, 'standard'));
    setMenuOpen(false);
  };

  // Drag the wordmark (or the lowered camera) up and down; 1:1 tracking,
  // rubber-band past the ends, and release continues with the finger's velocity.
  const makeDrag = () =>
    Gesture.Pan()
      .activeOffsetY([-8, 8])
      .onStart(() => {
        dragStart.set(open.get());
      })
      .onUpdate((e) => {
        const raw = dragStart.get() + e.translationY;
        const v =
          raw < 0
            ? rubberband(raw, MENU_HEIGHT)
            : raw > MENU_HEIGHT
              ? MENU_HEIGHT + rubberband(raw - MENU_HEIGHT, MENU_HEIGHT)
              : raw;
        open.set(v);
      })
      .onEnd((e) => {
        const rest = open.get() + project(e.velocityY);
        settle(rest > MENU_HEIGHT / 2 ? MENU_HEIGHT : 0, e.velocityY);
      });
  // One gesture object per detector (Gesture Handler requirement).
  const headerDrag = makeDrag();
  const contentDrag = makeDrag();

  const contentStyle = useAnimatedStyle(() => ({ transform: [{ translateY: open.get() }] }));
  const chevronStyle = useAnimatedStyle(() => ({
    opacity: interpolate(open.get(), [0, MENU_HEIGHT], [0.55, 1], 'clamp'),
    transform: [{ rotate: `${interpolate(open.get(), [0, MENU_HEIGHT], [0, 180], 'clamp')}deg` }],
  }));

  // ------------------------------------------------------------------

  const ensureScan = () => {
    const existing = getScan(scanId);
    if (existing) return existing.id;
    const s = createScan();
    setCreated(s.id);
    return s.id;
  };

  const capture = async () => {
    if (busy || !camera.current) return;
    setBusy(true);
    haptic.shutter();
    flash.set(withSequence(withTiming(0.55, { duration: 60 }), withTiming(0, { duration: 260 })));
    try {
      const photo = await camera.current.takePictureAsync();
      const id = ensureScan();
      const hint = lastFound.current && lastFound.current.found ? lastFound.current : undefined;
      addPhotoToScan(id, photo, hint);
    } catch (e) {
      console.warn('Capture failed', e);
      haptic.warning();
    } finally {
      setBusy(false);
    }
  };

  const importPhotos = async () => {
    haptic.tap();
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: 0,
      quality: 1,
      exif: false,
    });
    if (res.canceled) return;
    const id = ensureScan();
    for (const a of res.assets) {
      addPhotoToScan(id, { uri: a.uri, width: a.width, height: a.height, focalPx: 0 });
    }
  };

  const onPreviewLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setPreview({ width, height });
  };

  const pages = scan?.pages.length ?? 0;
  const next = useSharedValue(0);
  useEffect(() => {
    next.set(animate(pages > 0 ? 1 : 0, 'bouncy'));
  }, [pages, next]);
  const nextStyle = useAnimatedStyle(() => ({
    opacity: next.get(),
    transform: [{ scale: 0.6 + 0.4 * next.get() }],
  }));

  const granted = permission === 'granted';

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 16, paddingBottom: Math.max(insets.bottom, 16) }]}>
      <StatusBar style="light" />
      <GestureDetector gesture={headerDrag}>
        <Pressable
          style={styles.header}
          onPress={toggleMenu}
          accessibilityRole="button"
          accessibilityLabel="Nexscan, recent scans"
          accessibilityState={{ expanded: menuOpen }}
          accessibilityHint="Shows your recent scans">
          <ScannerGlyph size={50} />
          <AppText variant="brand" forceDark>
            Nexscan
          </AppText>
          <Animated.View style={chevronStyle}>
            <Icon name="chevronDown" size={16} color={C.textSecondary} />
          </Animated.View>
        </Pressable>
      </GestureDetector>

      <View style={styles.stage}>
        <View style={styles.menu}>
          <HistoryMenu open={open} onNavigate={closeMenu} />
        </View>

        <Animated.View style={[styles.content, contentStyle]}>
          <View style={[styles.preview, smooth]} onLayout={onPreviewLayout}>
            {/* The camera is the backdrop the glass buttons blur (Android). */}
            <GlassBackdrop
              style={StyleSheet.absoluteFill}
              overlay={
                <>
                  <View style={styles.previewTop} pointerEvents="box-none">
                    <GlassIconButton
                      icon="photos"
                      size={TOP_BUTTON}
                      accessibilityLabel="Import photos"
                      onPress={importPhotos}
                    />
                    {granted && (
                      <GlassIconButton
                        icon={torch ? 'torchOn' : 'torch'}
                        size={TOP_BUTTON}
                        tone={torch ? 'accent' : 'neutral'}
                        accessibilityLabel={torch ? 'Turn torch off' : 'Turn torch on'}
                        onPress={() => {
                          haptic.tap();
                          setTorch((t) => !t);
                        }}
                      />
                    )}
                  </View>
                </>
              }>
              {granted ? (
                <NexscanCameraView
                  ref={camera}
                  style={StyleSheet.absoluteFill}
                  active={focused}
                  torch={torch && focused}
                  onDocument={(e) => {
                    const shown = stabilizer.update(e.nativeEvent);
                    setDoc(shown);
                    if (e.nativeEvent.found) lastFound.current = e.nativeEvent;
                  }}
                />
              ) : (
                <PermissionPrompt
                  status={permission}
                  onAsk={async () => setPermission(await requestCameraPermissionAsync())}
                />
              )}
              {granted && <LiveOutline doc={doc} width={preview.width} height={preview.height} color={C.accent} />}
              <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.flash, flashStyle]} />
            </GlassBackdrop>

            {scan && scan.pages.length > 0 && <ThumbnailStrip scan={scan} />}
          </View>

          <View style={styles.controls}>
            <View style={styles.side} />
            <ShutterButton onPress={capture} disabled={!granted || busy} />
            <View style={styles.side}>
              <Animated.View style={nextStyle} pointerEvents={pages > 0 ? 'auto' : 'none'}>
                <GlassIconButton
                  icon="arrowRight"
                  size={64}
                  iconSize={28}
                  tone="accent"
                  accessibilityLabel="Review scan"
                  onPress={() => {
                    haptic.tap();
                    if (scanId) router.push({ pathname: '/scan/[id]', params: { id: scanId } });
                  }}
                />
              </Animated.View>
            </View>
          </View>

          {/* While the menu is open the lowered camera is a big "close" target
              that can also be dragged back up. */}
          {menuOpen && (
            <GestureDetector gesture={contentDrag}>
              <Pressable style={StyleSheet.absoluteFill} onPress={toggleMenu} accessibilityLabel="Close recent scans" />
            </GestureDetector>
          )}
        </Animated.View>
      </View>
    </View>
  );
}

function PermissionPrompt({ status, onAsk }: { status: PermissionStatus | null; onAsk: () => void }) {
  if (status === null) return null;
  const denied = status === 'denied';
  return (
    <View style={styles.permission}>
      <AppText variant="headline" forceDark style={{ textAlign: 'center' }}>
        Camera access needed
      </AppText>
      <AppText variant="callout" tone="secondary" forceDark style={{ textAlign: 'center' }}>
        Nexscan uses the camera to find and flatten your documents. Photos never leave your phone.
      </AppText>
      <PressableScale
        onPress={() => (denied ? Linking.openSettings() : onAsk())}
        style={styles.permissionButton}
        accessibilityRole="button">
        <AppText variant="label" tone="onAccent" forceDark>
          {denied ? 'Open Settings' : 'Allow Camera'}
        </AppText>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.background, gap: 16 },
  header: { height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, zIndex: 2 },
  stage: { flex: 1 },
  menu: { position: 'absolute', top: 0, left: 0, right: 0 },
  content: { flex: 1, gap: 16, backgroundColor: C.background },
  preview: {
    flex: 1,
    borderRadius: radius.preview,
    overflow: 'hidden',
    backgroundColor: '#111',
  },
  flash: { backgroundColor: '#fff' },
  previewTop: {
    position: 'absolute',
    top: TOP_INSET,
    left: TOP_INSET,
    right: TOP_INSET,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  controls: {
    height: 96,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 55,
  },
  side: { width: 64, height: 64 },
  permission: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 },
  permissionButton: {
    marginTop: 8,
    paddingHorizontal: 22,
    height: 48,
    borderRadius: 24,
    backgroundColor: C.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

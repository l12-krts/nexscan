import * as ImagePicker from 'expo-image-picker';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { GlassIconButton } from '@/components/GlassButton';
import { LiveOutline } from '@/components/LiveOutline';
import { PressableScale } from '@/components/Pressable';
import { ScannerGlyph } from '@/components/ScannerGlyph';
import { ShutterButton } from '@/components/ShutterButton';
import { ThumbnailStrip } from '@/components/ThumbnailStrip';
import { haptic } from '@/lib/haptics';
import { animate } from '@/lib/motion';
import { addPhotoToScan } from '@/lib/pipeline';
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
      <View style={styles.header} accessibilityRole="header">
        <ScannerGlyph size={50} />
        <AppText variant="brand" forceDark>
          Nexscan
        </AppText>
      </View>

      <View style={[styles.preview, smooth]} onLayout={onPreviewLayout}>
        {granted ? (
          <NexscanCameraView
            ref={camera}
            style={StyleSheet.absoluteFill}
            active={focused}
            torch={torch && focused}
            onDocument={(e) => {
              const d = e.nativeEvent;
              setDoc(d);
              if (d.found) lastFound.current = d;
            }}
          />
        ) : (
          <PermissionPrompt status={permission} onAsk={async () => setPermission(await requestCameraPermissionAsync())} />
        )}
        {granted && <LiveOutline doc={doc} width={preview.width} height={preview.height} color={C.accent} />}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.flash, flashStyle]} />

        <View style={styles.previewTop} pointerEvents="box-none">
          <GlassIconButton icon="photos" accessibilityLabel="Import photos" onPress={importPhotos} />
          {granted && (
            <GlassIconButton
              icon={torch ? 'torchOn' : 'torch'}
              tone={torch ? 'accent' : 'neutral'}
              accessibilityLabel={torch ? 'Turn torch off' : 'Turn torch on'}
              onPress={() => {
                haptic.tap();
                setTorch((t) => !t);
              }}
            />
          )}
        </View>

        {scan && scan.pages.length > 0 && <ThumbnailStrip scan={scan} />}
      </View>

      <View style={styles.controls}>
        <View style={styles.side}>
          <GlassIconButton
            icon="library"
            size={64}
            iconSize={26}
            accessibilityLabel="Recent scans"
            onPress={() => {
              haptic.tap();
              router.push('/recents');
            }}
          />
        </View>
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
  header: { height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  preview: {
    flex: 1,
    borderRadius: radius.preview,
    overflow: 'hidden',
    backgroundColor: '#111',
  },
  flash: { backgroundColor: '#fff' },
  previewTop: {
    position: 'absolute',
    top: 16,
    left: 16,
    right: 16,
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

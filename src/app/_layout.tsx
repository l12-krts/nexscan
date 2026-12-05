import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { TesseractHost } from '@/components/TesseractHost';
import { resumePending } from '@/lib/pipeline';
import { loadScans, useScans } from '@/lib/store';
import { palette } from '@/theme/tokens';
import { RouteError } from '@/components/RouteError';

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const { loaded, scans } = useScans();
  const dark = useColorScheme() !== 'light';

  useEffect(() => {
    void loadScans();
  }, []);

  useEffect(() => {
    if (!loaded) return;
    resumePending(scans);
    SplashScreen.hideAsync().catch(() => {});
    // Only once, on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  if (!loaded) return null;

  const bg = dark ? palette.dark.background : palette.light.background;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: bg }}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: bg } }}>
        <Stack.Screen name="index" options={{ contentStyle: { backgroundColor: palette.dark.background } }} />
        <Stack.Screen name="scan/[id]" />
        <Stack.Screen name="recents" />
        <Stack.Screen
          name="editor"
          options={{
            presentation: 'transparentModal',
            animation: 'none',
            gestureEnabled: false,
            contentStyle: { backgroundColor: 'transparent' },
          }}
        />
      </Stack>
      <TesseractHost />
    </GestureHandlerRootView>
  );
}

export { RouteError as ErrorBoundary };

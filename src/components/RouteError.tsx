import { router, type ErrorBoundaryProps } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { palette, smooth } from '@/theme/tokens';

import { AppText } from './AppText';
import { PressableScale } from './Pressable';

const C = palette.dark;

/**
 * Shown instead of closing the app when a screen throws. Release builds
 * otherwise terminate on an uncaught render error.
 */
export function RouteError({ error, retry }: ErrorBoundaryProps) {
  return (
    <View style={styles.wrap}>
      <AppText variant="headline" forceDark>
        Something went wrong
      </AppText>
      <AppText variant="footnote" tone="secondary" forceDark style={styles.msg} selectable>
        {error.message}
      </AppText>
      <View style={styles.row}>
        <PressableScale onPress={retry} style={[styles.button, smooth, { backgroundColor: C.accent }]}>
          <AppText variant="label" tone="onAccent" forceDark>
            Try Again
          </AppText>
        </PressableScale>
        <PressableScale
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          style={[styles.button, smooth, { backgroundColor: C.chipFill }]}>
          <AppText variant="label" forceDark>
            Go Back
          </AppText>
        </PressableScale>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 32, backgroundColor: C.background },
  msg: { textAlign: 'center' },
  row: { flexDirection: 'row', gap: 10, marginTop: 8 },
  button: { height: 44, paddingHorizontal: 18, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});

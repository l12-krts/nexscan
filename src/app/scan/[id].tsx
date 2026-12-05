import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useRef, useState, type ComponentRef } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { ExportPanel } from '@/components/ExportPanel';
import { GlassIconButton } from '@/components/GlassButton';
import { Icon } from '@/components/Icon';
import { PageFan } from '@/components/PageFan';
import { PressableScale } from '@/components/Pressable';
import { haptic } from '@/lib/haptics';
import { deleteScan, updateScan, useScan } from '@/lib/store';
import { type as typeScale } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';
import { RouteError } from '@/components/RouteError';

/** Figma "iPhone/Android – Scan View". */
export default function ScanScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const scan = useScan(id);
  const insets = useSafeAreaInsets();
  const { colors, dark } = useTheme();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const input = useRef<ComponentRef<typeof TextInput>>(null);

  if (!scan) {
    return (
      <View style={[styles.empty, { backgroundColor: colors.background }]}>
        <AppText tone="secondary">This scan was deleted.</AppText>
      </View>
    );
  }

  const n = scan.pages.length;
  const commitTitle = () => {
    const t = draft.trim();
    if (t && t !== scan.title) updateScan(scan.id, { title: t });
    setEditing(false);
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
        <GlassIconButton
          icon="back"
          accessibilityLabel="Back to camera"
          color={colors.text}
          tone={dark ? 'neutral' : 'light'}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
        <View style={styles.titleRow}>
          {editing ? (
            <TextInput
              ref={input}
              value={draft}
              onChangeText={setDraft}
              onBlur={commitTitle}
              onSubmitEditing={commitTitle}
              autoFocus
              selectTextOnFocus
              returnKeyType="done"
              maxLength={80}
              style={[typeScale.title, styles.titleInput, { color: colors.text }]}
              accessibilityLabel="Scan name"
            />
          ) : (
            <PressableScale
              style={styles.titlePress}
              accessibilityRole="button"
              accessibilityLabel={`Rename ${scan.title}`}
              onPress={() => {
                haptic.tap();
                setDraft(scan.title);
                setEditing(true);
              }}>
              <AppText variant="title" numberOfLines={1} style={styles.title}>
                {scan.title}
              </AppText>
              <Icon name="pencil" size={20} color={colors.text} />
            </PressableScale>
          )}
        </View>
        <GlassIconButton
          icon="trash"
          accessibilityLabel="Delete scan"
          color={colors.text}
          tone={dark ? 'neutral' : 'light'}
          onPress={() =>
            Alert.alert('Delete this scan?', 'Its pages are removed from Nexscan. Exported files are kept.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () => {
                  haptic.warning();
                  deleteScan(scan.id);
                  router.dismissTo('/');
                },
              },
            ])
          }
        />
      </View>

      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 32 }]}
        keyboardShouldPersistTaps="handled">
        <View style={styles.rowBetween}>
          <AppText variant="label" tone="secondary">
            {n === 1 ? '1 Page' : `${n} Pages`}
          </AppText>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Add pages"
            style={styles.add}
            onPress={() => {
              haptic.tap();
              router.dismissTo({ pathname: '/', params: { scanId: scan.id } });
            }}>
            <Icon name="plus" size={16} color={colors.accent} />
            <AppText variant="label" tone="accent">
              Add Pages
            </AppText>
          </PressableScale>
        </View>

        <PageFan scan={scan} />

        <AppText variant="heading" tone="secondary" style={styles.exportHeading}>
          Export
        </AppText>
        <ExportPanel scan={scan} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 10,
    paddingBottom: 8,
  },
  titleRow: { flex: 1, alignItems: 'center' },
  titlePress: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '100%', paddingVertical: 8 },
  title: { flexShrink: 1 },
  titleInput: { alignSelf: 'stretch', textAlign: 'center', paddingVertical: 6 },
  body: { paddingHorizontal: 12, paddingTop: 12, gap: 6 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12 },
  add: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6 },
  exportHeading: { paddingHorizontal: 12, marginTop: 18, marginBottom: 12 },
});

export { RouteError as ErrorBoundary };

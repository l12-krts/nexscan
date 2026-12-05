import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { runExport, scanText, type ExportFormat, type PageSize } from '@/lib/export';
import { haptic } from '@/lib/haptics';
import { animate, layoutSpring } from '@/lib/motion';
import { OCR_LANGUAGES, type OcrLanguage } from '@/lib/ocr';
import type { Scan } from '@/lib/store';
import { radius, smooth } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';

import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';
import { Segmented } from './native/Segmented';
import { Slider } from './native/Slider';
import { PressableScale } from './Pressable';

const FORMATS: { value: ExportFormat; label: string; sub: string; icon: IconName }[] = [
  { value: 'pdf', label: 'PDF', sub: 'Images', icon: 'doc' },
  { value: 'pdf-ocr', label: 'PDF', sub: 'Searchable', icon: 'wand' },
  { value: 'docx', label: 'Word', sub: 'DOCX', icon: 'pencil' },
  { value: 'txt', label: 'Text', sub: 'TXT', icon: 'copy' },
  { value: 'photos', label: 'Photos', sub: 'JPEG', icon: 'photos' },
];

// Everything inside the panel is concentric with it: inner radius = panel radius − padding.
const PANEL_PAD = 18;
const INNER_RADIUS = radius.panel - PANEL_PAD;

const ACTION: Record<ExportFormat, string> = {
  pdf: 'Share PDF',
  'pdf-ocr': 'Share Searchable PDF',
  docx: 'Share Word Document',
  txt: 'Share Text',
  photos: 'Save to Photos',
};

/** Figma "Frame 11": the export options panel. */
export function ExportPanel({ scan }: { scan: Scan }) {
  const { colors, dark } = useTheme();
  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [pageSize, setPageSize] = useState<PageSize>('a4');
  const [quality, setQuality] = useState(0.75);
  const [langs, setLangs] = useState<OcrLanguage[]>(['en', 'el']);
  const [progress, setProgress] = useState<{ label: string; frac: number } | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const usesText = format === 'pdf-ocr' || format === 'docx' || format === 'txt';
  const usesSize = format === 'pdf' || format === 'pdf-ocr' || format === 'docx';
  const usesQuality = format === 'pdf' || format === 'pdf-ocr' || format === 'photos';
  const ready = scan.pages.filter((p) => p.status === 'ready').length;
  const waiting = scan.pages.length - ready;

  const go = async () => {
    if (progress) return;
    haptic.tap();
    setMessage(null);
    setProgress({ label: 'Preparing…', frac: 0 });
    try {
      const msg = await runExport(scan, {
        format,
        pageSize,
        quality,
        languages: langs.length ? langs : ['en'],
        onProgress: (done, total, label) => setProgress({ label, frac: total ? done / total : 0 }),
      });
      haptic.success();
      setMessage({ text: msg });
    } catch (e) {
      haptic.warning();
      setMessage({ text: e instanceof Error ? e.message : 'Export failed', error: true });
    } finally {
      setProgress(null);
    }
  };

  const copy = async () => {
    if (progress) return;
    haptic.tap();
    setProgress({ label: 'Reading text…', frac: 0 });
    try {
      await Clipboard.setStringAsync(await scanText(scan, langs.length ? langs : ['en']));
      haptic.success();
      setMessage({ text: 'Text copied' });
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : 'Could not read text', error: true });
    } finally {
      setProgress(null);
    }
  };

  return (
    <View style={[styles.panel, { backgroundColor: colors.surface }, smooth]}>
      <View style={styles.formats}>
        {FORMATS.map((f) => (
          <FormatTile
            key={f.value}
            {...f}
            selected={format === f.value}
            onPress={() => {
              haptic.tap();
              setFormat(f.value);
            }}
          />
        ))}
      </View>

      {usesSize && (
        <Animated.View entering={layoutSpring(FadeIn)} exiting={FadeOut.duration(120)} style={styles.section}>
          <AppText variant="footnote" tone="secondary">
            Page size
          </AppText>
          <Segmented
            dark={dark}
            value={pageSize}
            onChange={setPageSize}
            options={[
              { value: 'fit', label: 'Fit' },
              { value: 'a4', label: 'A4' },
              { value: 'letter', label: 'Letter' },
            ]}
          />
        </Animated.View>
      )}

      {usesQuality && (
        <Animated.View entering={layoutSpring(FadeIn)} exiting={FadeOut.duration(120)} style={styles.section}>
          <View style={styles.rowBetween}>
            <AppText variant="footnote" tone="secondary">
              Quality
            </AppText>
            <AppText variant="footnote" tone="tertiary">
              {quality < 0.34 ? 'Smaller file' : quality < 0.67 ? 'Balanced' : 'Sharpest'}
            </AppText>
          </View>
          <Slider value={quality} min={0} max={1} onChange={setQuality} accent={colors.accent} dark={dark} />
        </Animated.View>
      )}

      {usesText && (
        <Animated.View entering={layoutSpring(FadeIn)} exiting={FadeOut.duration(120)} style={styles.section}>
          <AppText variant="footnote" tone="secondary">
            Text languages
          </AppText>
          <View style={styles.chips}>
            {OCR_LANGUAGES.map((l) => {
              const on = langs.includes(l.code);
              return (
                <Pressable
                  key={l.code}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  onPress={() => {
                    haptic.tap();
                    setLangs((s) => (on ? s.filter((x) => x !== l.code) : [...s, l.code]));
                  }}
                  style={[
                    styles.chip,
                    smooth,
                    { backgroundColor: on ? colors.accent : colors.chipFill },
                  ]}>
                  <AppText variant="footnote" color={on ? colors.onAccent : colors.text}>
                    {l.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </Animated.View>
      )}

      <View style={styles.actions}>
        <PrimaryButton
          label={progress ? progress.label : ACTION[format]}
          busy={!!progress}
          frac={progress?.frac ?? 0}
          disabled={ready === 0}
          onPress={go}
        />
        {usesText && (
          <PressableScale onPress={copy} style={[styles.secondary, smooth, { backgroundColor: colors.chipFill }]}>
            <Icon name="copy" size={18} color={colors.text} />
            <AppText variant="label">Copy Text</AppText>
          </PressableScale>
        )}
        {waiting > 0 && (
          <AppText variant="footnote" tone="tertiary" style={styles.center}>
            {waiting === 1 ? '1 page is still processing' : `${waiting} pages are still processing`}
          </AppText>
        )}
        {message && (
          <Animated.View entering={layoutSpring(FadeIn)} exiting={FadeOut}>
            <AppText variant="footnote" tone={message.error ? 'danger' : 'secondary'} style={styles.center}>
              {message.text}
            </AppText>
          </Animated.View>
        )}
      </View>
    </View>
  );
}

function FormatTile({
  label,
  sub,
  icon,
  selected,
  onPress,
}: {
  label: string;
  sub: string;
  icon: IconName;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${label} ${sub}`}
      containerStyle={styles.tileCell}
      style={[
        styles.tile,
        smooth,
        {
          backgroundColor: selected ? colors.accent : colors.chipFill,
        },
      ]}>
      <Icon name={icon} size={20} color={selected ? colors.onAccent : colors.textSecondary} />
      <View>
        <AppText variant="callout" color={selected ? colors.onAccent : colors.text}>
          {label}
        </AppText>
        <AppText variant="caption" color={selected ? 'rgba(255,255,255,0.8)' : colors.textTertiary}>
          {sub}
        </AppText>
      </View>
    </PressableScale>
  );
}

function PrimaryButton({
  label,
  busy,
  frac,
  disabled,
  onPress,
}: {
  label: string;
  busy: boolean;
  frac: number;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const fill = useSharedValue(0);
  useEffect(() => {
    fill.set(animate(busy ? Math.max(0.04, frac) : 0, 'standard'));
  }, [busy, frac, fill]);
  const bar = useAnimatedStyle(() => ({ width: `${fill.get() * 100}%` }));
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityState={{ busy, disabled }}
      style={[styles.primary, smooth, { backgroundColor: colors.accent, opacity: disabled ? 0.5 : 1 }]}>
      <Animated.View style={[styles.progress, bar]} />
      {busy && <ActivityIndicator color={colors.onAccent} />}
      <AppText variant="headline" tone="onAccent">
        {label}
      </AppText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  panel: { borderRadius: radius.panel, padding: PANEL_PAD, gap: 18, overflow: 'hidden' },
  formats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tileCell: { flexGrow: 1, width: '31%' },
  tile: {
    flex: 1,
    minHeight: 64,
    borderRadius: INNER_RADIUS,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  section: { gap: 10 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { height: 34, paddingHorizontal: 14, borderRadius: 17, justifyContent: 'center' },
  actions: { gap: 10 },
  primary: {
    height: 54,
    borderRadius: INNER_RADIUS,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 10,
    overflow: 'hidden',
  },
  progress: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,0.18)' },
  secondary: {
    height: 48,
    borderRadius: INNER_RADIUS,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  center: { textAlign: 'center' },
});

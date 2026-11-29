import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Icon } from '@/components/Icon';
import { Segmented } from '@/components/native/Segmented';
import { Slider } from '@/components/native/Slider';
import { PressableScale } from '@/components/Pressable';
import { haptic } from '@/lib/haptics';
import { DEFAULT_COLOR, type ColorSettings } from '@/lib/store';
import { palette } from '@/theme/tokens';

const C = palette.dark;

const MODES = [
  { value: '1', label: 'Auto' },
  { value: '0', label: 'Original' },
  { value: '2', label: 'Gray' },
  { value: '3', label: 'B&W' },
];

export function ColorTools({
  color,
  onChange,
  onCommit,
}: {
  color: ColorSettings;
  onChange: (c: ColorSettings) => void;
  onCommit?: () => void;
}) {
  const row = (label: string, key: 'brightness' | 'contrast' | 'temperature', disabled?: boolean) =>
    disabled ? null : (
      <View style={styles.row} key={key}>
        <AppText variant="footnote" tone="secondary" forceDark style={styles.label}>
          {label}
        </AppText>
        <Slider
          value={color[key]}
          min={-1}
          max={1}
          dark
          accent={C.accent}
          onChange={(v) => onChange({ ...color, [key]: Math.abs(v) < 0.04 ? 0 : v })}
          onEnd={onCommit}
        />
      </View>
    );
  const mono = color.mode === 2 || color.mode === 3;
  const changed = color.brightness || color.contrast || color.temperature;
  return (
    <View style={styles.wrap}>
      <Segmented
        dark
        value={String(color.mode)}
        options={MODES}
        onChange={(v) => {
          onChange({ ...color, mode: Number(v) as ColorSettings['mode'] });
          onCommit?.();
        }}
      />
      {row('Brightness', 'brightness')}
      {row('Contrast', 'contrast')}
      {row('Warmth', 'temperature', mono)}
      <PressableScale
        disabled={!changed}
        style={[styles.reset, { opacity: changed ? 1 : 0.4 }]}
        accessibilityRole="button"
        onPress={() => {
          haptic.tap();
          onChange({ ...DEFAULT_COLOR, mode: color.mode });
          onCommit?.();
        }}>
        <Icon name="reset" size={15} color={C.textSecondary} />
        <AppText variant="footnote" tone="secondary" forceDark>
          Reset adjustments
        </AppText>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  label: { width: 78 },
  reset: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center', paddingVertical: 4 },
});

import { Pressable, StyleSheet, Text, View } from 'react-native';

import { palette } from '@/theme/tokens';

import type { SegmentedProps } from './types';

/** Web preview fallback. */
export function Segmented<T extends string>({ options, value, onChange, style, dark }: SegmentedProps<T>) {
  const c = dark ? palette.dark : palette.light;
  return (
    <View style={[styles.row, { backgroundColor: c.chipFill }, style]}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            style={[styles.seg, on && { backgroundColor: dark ? '#636366' : '#fff' }]}>
            <Text style={{ color: c.text, fontSize: 13, fontWeight: on ? '600' : '500' }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', borderRadius: 9, padding: 2, height: 34, alignSelf: 'stretch' },
  seg: { flex: 1, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
});

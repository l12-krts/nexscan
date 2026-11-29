import { Host, Picker, Text } from '@expo/ui/swift-ui';
import { pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';

import { haptic } from '@/lib/haptics';

import type { SegmentedProps } from './types';

/** Native UISegmentedControl (SwiftUI), which picks up Liquid Glass on iOS 26. */
export function Segmented<T extends string>({ options, value, onChange, style, dark }: SegmentedProps<T>) {
  return (
    <Host style={[{ height: 34, alignSelf: 'stretch' }, style]} colorScheme={dark ? 'dark' : undefined}>
      <Picker
        modifiers={[pickerStyle('segmented')]}
        selection={value}
        onSelectionChange={(v) => {
          haptic.tap();
          onChange(v as T);
        }}>
        {options.map((o) => (
          <Text key={o.value} modifiers={[tag(o.value)]}>
            {o.label}
          </Text>
        ))}
      </Picker>
    </Host>
  );
}

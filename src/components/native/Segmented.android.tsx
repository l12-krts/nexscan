import { Host, SegmentedButton, SingleChoiceSegmentedButtonRow, Text } from '@expo/ui/jetpack-compose';

import { haptic } from '@/lib/haptics';

import type { SegmentedProps } from './types';

/** Material 3 single-choice segmented buttons (Jetpack Compose). */
export function Segmented<T extends string>({ options, value, onChange, style, dark }: SegmentedProps<T>) {
  return (
    <Host style={[{ height: 48, alignSelf: 'stretch' }, style]} colorScheme={dark ? 'dark' : undefined}>
      <SingleChoiceSegmentedButtonRow>
        {options.map((o) => (
          <SegmentedButton
            key={o.value}
            selected={o.value === value}
            onClick={() => {
              haptic.tap();
              onChange(o.value);
            }}>
            <SegmentedButton.Label>
              <Text>{o.label}</Text>
            </SegmentedButton.Label>
          </SegmentedButton>
        ))}
      </SingleChoiceSegmentedButtonRow>
    </Host>
  );
}

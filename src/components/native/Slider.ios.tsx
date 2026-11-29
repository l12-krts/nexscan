import { Host, Slider as SwiftSlider } from '@expo/ui/swift-ui';
import { tint } from '@expo/ui/swift-ui/modifiers';

import type { SliderProps } from './types';

/** Native SwiftUI slider. */
export function Slider({ value, min = -1, max = 1, onChange, onEnd, style, dark, accent }: SliderProps) {
  return (
    <Host style={[{ height: 32, flex: 1 }, style]} colorScheme={dark ? 'dark' : undefined}>
      <SwiftSlider
        value={value}
        min={min}
        max={max}
        modifiers={[tint(accent)]}
        onValueChange={onChange}
        onEditingChanged={(editing) => {
          if (!editing) onEnd?.();
        }}
      />
    </Host>
  );
}

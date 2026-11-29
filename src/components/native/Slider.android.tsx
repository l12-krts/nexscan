import { Host, Slider as ComposeSlider } from '@expo/ui/jetpack-compose';

import type { SliderProps } from './types';

/** Material 3 slider (Jetpack Compose). */
export function Slider({ value, min = -1, max = 1, onChange, onEnd, style, dark, accent }: SliderProps) {
  return (
    <Host style={[{ height: 40, flex: 1 }, style]} colorScheme={dark ? 'dark' : undefined}>
      <ComposeSlider
        value={value}
        min={min}
        max={max}
        colors={{ thumbColor: accent, activeTrackColor: accent }}
        onValueChange={onChange}
        onValueChangeFinished={onEnd}
      />
    </Host>
  );
}

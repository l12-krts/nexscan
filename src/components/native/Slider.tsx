import { View } from 'react-native';

import type { SliderProps } from './types';

/** Web preview fallback: a static track showing the value. */
export function Slider({ value, min = -1, max = 1, style, accent, dark }: SliderProps) {
  const t = (value - min) / (max - min);
  return (
    <View style={[{ height: 32, flex: 1, justifyContent: 'center' }, style]}>
      <View style={{ height: 4, borderRadius: 2, backgroundColor: dark ? '#48484A' : '#D1D1D6' }}>
        <View style={{ width: `${t * 100}%`, height: 4, borderRadius: 2, backgroundColor: accent }} />
      </View>
      <View
        style={{
          position: 'absolute',
          left: `${t * 100}%`,
          marginLeft: -12,
          width: 24,
          height: 24,
          borderRadius: 12,
          backgroundColor: '#fff',
          shadowColor: '#000',
          shadowOpacity: 0.2,
          shadowRadius: 4,
          shadowOffset: { width: 0, height: 2 },
        }}
      />
    </View>
  );
}

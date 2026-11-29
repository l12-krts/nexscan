import type { StyleProp, ViewStyle } from 'react-native';

export type SegmentedProps<T extends string> = {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  style?: StyleProp<ViewStyle>;
  dark?: boolean;
};

export type SliderProps = {
  value: number;
  min?: number;
  max?: number;
  onChange: (v: number) => void;
  onEnd?: () => void;
  style?: StyleProp<ViewStyle>;
  dark?: boolean;
  accent: string;
};

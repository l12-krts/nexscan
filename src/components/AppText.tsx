import { Text, type TextProps } from 'react-native';

import { type as typeScale } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';

type Variant = keyof typeof typeScale;

export type AppTextProps = TextProps & {
  variant?: Variant;
  color?: string;
  tone?: 'primary' | 'secondary' | 'tertiary' | 'accent' | 'onAccent' | 'danger';
  forceDark?: boolean;
};

export function AppText({ variant = 'body', color, tone = 'primary', forceDark, style, ...rest }: AppTextProps) {
  const { colors } = useTheme(forceDark);
  const toneColor = {
    primary: colors.text,
    secondary: colors.textSecondary,
    tertiary: colors.textTertiary,
    accent: colors.accent,
    onAccent: colors.onAccent,
    danger: colors.danger,
  }[tone];
  return <Text {...rest} style={[typeScale[variant], { color: color ?? toneColor }, style]} />;
}

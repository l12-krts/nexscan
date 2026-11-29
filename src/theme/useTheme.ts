import { useColorScheme } from 'react-native';

import { palette, type Palette } from './tokens';

export function useTheme(forceDark = false): { colors: Palette; dark: boolean } {
  const scheme = useColorScheme();
  const dark = forceDark || scheme !== 'light';
  return { colors: dark ? palette.dark : palette.light, dark };
}

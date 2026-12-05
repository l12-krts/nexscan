import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ColorValue, StyleProp, ViewStyle } from 'react-native';

/**
 * Native icons everywhere: SF Symbols on iOS, Material Symbols on Android.
 * Names are paired here so screens only use one vocabulary.
 */
const icons = {
  torch: { ios: 'flashlight.off.fill', android: 'flashlight_off', web: 'flashlight_off' },
  torchOn: { ios: 'flashlight.on.fill', android: 'flashlight_on', web: 'flashlight_on' },
  photos: { ios: 'photo.on.rectangle.angled', android: 'add_photo_alternate', web: 'add_photo_alternate' },
  library: { ios: 'square.stack.3d.up', android: 'library_books', web: 'library_books' },
  close: { ios: 'xmark', android: 'close', web: 'close' },
  arrowRight: { ios: 'arrow.right', android: 'arrow_forward', web: 'arrow_forward' },
  back: { ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' },
  chevronDown: { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' },
  check: { ios: 'checkmark', android: 'check', web: 'check' },
  pencil: { ios: 'pencil', android: 'edit', web: 'edit' },
  rotate: { ios: 'rotate.right', android: 'rotate_right', web: 'rotate_right' },
  trash: { ios: 'trash', android: 'delete', web: 'delete' },
  share: { ios: 'square.and.arrow.up', android: 'share', web: 'share' },
  copy: { ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' },
  plus: { ios: 'plus', android: 'add', web: 'add' },
  camera: { ios: 'camera.fill', android: 'photo_camera', web: 'photo_camera' },
  crop: { ios: 'crop', android: 'crop', web: 'crop' },
  tune: { ios: 'slider.horizontal.3', android: 'tune', web: 'tune' },
  wand: { ios: 'wand.and.stars', android: 'auto_fix_high', web: 'auto_fix_high' },
  doc: { ios: 'doc.text', android: 'description', web: 'description' },
  more: { ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' },
  reset: { ios: 'arrow.counterclockwise', android: 'restart_alt', web: 'restart_alt' },
  warning: { ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' },
} as const;

export type IconName = keyof typeof icons;

export function Icon({
  name,
  size = 22,
  color,
  weight = 'semibold',
  style,
}: {
  name: IconName;
  size?: number;
  color: ColorValue;
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <SymbolView
      name={icons[name] as SymbolViewProps['name']}
      size={size}
      tintColor={color}
      weight={weight}
      resizeMode="scaleAspectFit"
      style={[{ width: size, height: size }, style]}
    />
  );
}

import * as Haptics from 'expo-haptics';

/** Feedback fires on the same frame as the visual change it belongs to. */
export const haptic = {
  tap: () => void Haptics.selectionAsync().catch(() => {}),
  shutter: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}),
  snap: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}),
  lift: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid).catch(() => {}),
  success: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}),
  warning: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {}),
};

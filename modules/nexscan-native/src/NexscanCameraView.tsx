import { requireNativeViewManager } from 'expo-modules-core';
import type { Ref } from 'react';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';

import type { CameraViewRef, LiveDocumentEvent } from './types';

export type NexscanCameraViewProps = ViewProps & {
  ref?: Ref<CameraViewRef>;
  active?: boolean;
  torch?: boolean;
  onDocument?: (event: NativeSyntheticEvent<LiveDocumentEvent>) => void;
  onCameraReady?: () => void;
  onCameraError?: (event: NativeSyntheticEvent<{ message: string }>) => void;
};

const NativeView = requireNativeViewManager<NexscanCameraViewProps>('NexscanNative');

export function NexscanCameraView(props: NexscanCameraViewProps) {
  return <NativeView {...props} />;
}

import { Image } from 'expo-image';
import { useEffect, useImperativeHandle, type Ref } from 'react';
import { StyleSheet, View, type NativeSyntheticEvent, type ViewProps } from 'react-native';

import type { CameraViewRef, LiveDocumentEvent } from './types';

export type NexscanCameraViewProps = ViewProps & {
  ref?: Ref<CameraViewRef>;
  active?: boolean;
  torch?: boolean;
  onDocument?: (event: NativeSyntheticEvent<LiveDocumentEvent>) => void;
  onCameraReady?: () => void;
  onCameraError?: (event: NativeSyntheticEvent<{ message: string }>) => void;
};

const scene = require('../../../assets/demo/camera.jpg');

/** Web preview stub: shows a still "viewfinder" with a fake detection. */
export function NexscanCameraView({ ref, style, onDocument }: NexscanCameraViewProps) {
  useImperativeHandle(ref, () => ({
    async takePictureAsync() {
      return { uri: '/assets/demo/page1.jpg', width: 612, height: 612, focalPx: 0 };
    },
  }));
  useEffect(() => {
    const t = setTimeout(() => {
      onDocument?.({
        nativeEvent: {
          found: true,
          confidence: 0.9,
          curved: false,
          corners: [
            [0.2, 0.42],
            [0.78, 0.4],
            [0.84, 0.78],
            [0.16, 0.8],
          ],
          top: [],
          right: [],
          bottom: [],
          left: [],
          frameWidth: 450,
          frameHeight: 600,
        },
      } as unknown as NativeSyntheticEvent<LiveDocumentEvent>);
    }, 300);
    return () => clearTimeout(t);
  }, [onDocument]);
  return (
    <View style={style}>
      <Image source={scene} style={StyleSheet.absoluteFill} contentFit="cover" />
    </View>
  );
}

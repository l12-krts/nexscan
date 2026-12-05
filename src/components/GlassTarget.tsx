import { BlurTargetView } from 'expo-blur';
import { createContext, useContext, useRef, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

type Target = RefObject<ComponentRef<typeof View> | null>;

const GlassTargetContext = createContext<Target | null>(null);

/** The view that glass surfaces layered over it should blur (Android). */
export function useGlassTarget() {
  return useContext(GlassTargetContext);
}

/**
 * Android blur needs to know what is underneath. Wrap the content to be
 * blurred in `GlassBackdrop` and put the glass controls in `overlay`; they
 * sit on top and blur the backdrop. (On iOS this is a plain view.)
 */
export function GlassBackdrop({
  children,
  overlay,
  style,
}: {
  children: ReactNode;
  overlay?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  return (
    <GlassTargetContext.Provider value={ref}>
      <BlurTargetView ref={ref} style={style}>
        {children}
      </BlurTargetView>
      {overlay}
    </GlassTargetContext.Provider>
  );
}

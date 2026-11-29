import Svg, { Path } from 'react-native-svg';

/** The Figma "Scanner" mark, redrawn as a vector. */
export function ScannerGlyph({ size = 50, color = '#fff' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Path
        fill={color}
        fillRule="evenodd"
        d="M14 14.5H50C52.5 14.5 53.6 17.4 52 19.1L45.4 26.4L52.2 33.5C53.4 34.7 54 36.4 54 38.1V45C54 48.9 50.9 52 47 52H17C13.1 52 10 48.9 10 45V38.1C10 36.4 10.6 34.7 11.8 33.5L18.6 26.4L12 19.1C10.4 17.4 11.5 14.5 14 14.5ZM25.6 28.4H38.4C39 28.4 39.5 28.7 39.8 29.2L42.8 34.2H21.2L24.2 29.2C24.5 28.7 25 28.4 25.6 28.4ZM38 41.2H44.4C45.2 41.2 45.8 41.8 45.8 42.6C45.8 43.4 45.2 44 44.4 44H38C37.2 44 36.6 43.4 36.6 42.6C36.6 41.8 37.2 41.2 38 41.2Z"
      />
    </Svg>
  );
}

import { View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { U_MARK_HEIGHT, U_MARK_PATH, U_MARK_VIEW_BOX, U_MARK_WIDTH } from "~/brand/u-mark-path";

/** The Ü mark (public/brand/sheltuh-u-upper.svg), `size` tall. Decorative: what it sits in carries the name. */
export function UMark({ size = 24, color }: { size?: number; color: string }) {
  // Hidden on a View around it: react-native-svg would hand the props to the web's <svg> (Icon.tsx).
  const width = (size * U_MARK_WIDTH) / U_MARK_HEIGHT;
  return (
    <View style={{ width, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={width} height={size} viewBox={U_MARK_VIEW_BOX} fill={color}>
        <Path d={U_MARK_PATH} />
      </Svg>
    </View>
  );
}

import Svg, { Path } from "react-native-svg";
import { U_MARK_HEIGHT, U_MARK_PATH, U_MARK_VIEW_BOX, U_MARK_WIDTH } from "~/brand/u-mark-path";

/** The Ü mark (public/brand/sheltuh-u-upper.svg), `size` tall. Decorative: what it sits in carries the name. */
export function UMark({ size = 24, color }: { size?: number; color: string }) {
  return (
    <Svg
      width={(size * U_MARK_WIDTH) / U_MARK_HEIGHT}
      height={size}
      viewBox={U_MARK_VIEW_BOX}
      fill={color}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Path d={U_MARK_PATH} />
    </Svg>
  );
}

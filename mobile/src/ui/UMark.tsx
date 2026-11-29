import Svg, { Path } from "react-native-svg";
import { U_MARK_PATH, U_MARK_VIEW_BOX } from "~/brand/u-mark-path";

/** The ü mark (public/brand/sheltuh-u.svg). Decorative: what it sits in carries the name. */
export function UMark({ size = 24, color }: { size?: number; color: string }) {
  // The mark is 66.741 × 100.391.
  return (
    <Svg
      width={(size * 66.741) / 100.391}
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

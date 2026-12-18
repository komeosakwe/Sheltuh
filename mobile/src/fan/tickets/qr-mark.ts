import { U_MARK_VIEW_BOX } from "~/brand/u-mark-path";
import { QR_QUIET_ZONE_MODULES } from "~/shared";

/** Where the ü sits in a QR `size` modules wide (quiet zone included): its square, and the glyph's transform. */
export interface QrMarkPlacement {
  /** The mark's square (QR_LOGO_MARK_MODULES wide), in view-box units: the same offset on both axes. */
  box: { x: number; y: number; size: number };
  /** Maps the glyph's own view box into `box`, fitted and centred (SVG's default `xMidYMid meet`). */
  transform: string;
}

/**
 * The ü's placement in the plate's view box. Drawn as a `<G transform>` rather than a nested `<Svg x y viewBox>`:
 * react-native-svg's nested Svg ignores `x` and `y` (it becomes its own native view at the parent's origin), which put
 * the mark in the top-left corner of the quiet zone and left the cleared centre empty on iOS and Android.
 */
export function qrMarkPlacement(mark: { start: number; size: number }, viewBox: string = U_MARK_VIEW_BOX): QrMarkPlacement {
  const [minX, minY, width, height] = viewBox.split(/[\s,]+/).map(Number);
  const offset = mark.start + QR_QUIET_ZONE_MODULES;
  const scale = Math.min(mark.size / width, mark.size / height);
  const x = offset + (mark.size - width * scale) / 2;
  const y = offset + (mark.size - height * scale) / 2;
  return {
    box: { x: offset, y: offset, size: mark.size },
    transform: `translate(${x} ${y}) scale(${scale}) translate(${-minX} ${-minY})`,
  };
}

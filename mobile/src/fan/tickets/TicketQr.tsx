import { useMemo } from "react";
import { PixelRatio, useWindowDimensions, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { U_MARK_PATH, U_MARK_VIEW_BOX } from "~/brand/u-mark-path";
import { QR_QUIET_ZONE_MODULES, ticketQrLabel, ticketQrSvgPath, ticketQrSymbol } from "~/shared";

/** Below this window width a module is 7pt (231 for the 33-module symbol); 8pt (264) otherwise. */
export const QR_NARROW_WIDTH = 328;

/**
 * The QR's side in points (docs/design/app-fan-b4.md §5.10): 7 or 8 points per module, nudged so a module is a whole
 * number of the screen's pixels (unchanged at 1×, 2× and 3×; on a 2.625× Android screen, 8pt is 21px, 8.0pt).
 */
export function qrSide(modules: number, windowWidth: number, pixelRatio: number): number {
  const target = windowWidth < QR_NARROW_WIDTH ? 7 : 8;
  const pixels = Math.max(1, Math.round(target * pixelRatio));
  return (modules * pixels) / pixelRatio;
}

/**
 * A ticket's scannable QR (docs/design/app-fan-b4.md §5.10, P5), drawn natively from the web's shared encoder
 * (`ticketQrSymbol`, the same symbol as the web's TicketQr and the ticket email): pure black modules on a white plate
 * with its 4-module quiet zone, the ü in the cleared centre. Literal black and white, so no theme can tint a code a
 * door must read. An image named "QR code for ticket {code}". Nothing for a code that isn't a real one.
 * react-native-svg has no `shapeRendering`: whole points per module (7 or 8) keep every edge on a pixel instead.
 */
export function TicketQr({ code, checkedIn = false }: { code: string; checkedIn?: boolean }) {
  const { width } = useWindowDimensions();
  const drawn = useMemo(() => {
    const symbol = ticketQrSymbol(code);
    return symbol ? { symbol, ...ticketQrSvgPath(symbol.matrix) } : null;
  }, [code]);
  if (!drawn) return null;
  const { symbol, d, size } = drawn;
  const side = qrSide(size, width, PixelRatio.get());
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={checkedIn ? `${ticketQrLabel(code)}, checked in` : ticketQrLabel(code)} style={{ width: side, height: side }} testID="ticket-qr">
      <Svg width={side} height={side} viewBox={`0 0 ${size} ${size}`}>
        <Rect width={size} height={size} fill="#ffffff" />
        <Path d={d} fill="#000000" />
        <Svg
          x={symbol.mark.start + QR_QUIET_ZONE_MODULES}
          y={symbol.mark.start + QR_QUIET_ZONE_MODULES}
          width={symbol.mark.size}
          height={symbol.mark.size}
          viewBox={U_MARK_VIEW_BOX}
        >
          <Path d={U_MARK_PATH} fill="#000000" />
        </Svg>
      </Svg>
    </View>
  );
}

import type { CSSProperties } from "react";
import { U_MARK } from "@/components/brand/marks";
import { QR_QUIET_ZONE_MODULES, ticketQrLabel, ticketQrMatrix, ticketQrSvgPath, ticketQrSymbol } from "@/lib/ticket-qr";

/**
 * Keeps the plate black on white whatever the page does to colour: Windows
 * High Contrast (forced colours), print's "background graphics" setting and
 * browsers' automatic dark modes. All three properties are inherited, so they
 * reach the SVG inside.
 */
const PLATE_STYLE: CSSProperties = {
  forcedColorAdjust: "none",
  printColorAdjust: "exact",
  colorScheme: "only light",
};

/**
 * The scannable QR for a ticket code (docs/design/check-in.md §5.B1, with the
 * centre ü of docs/design/ticket-email.md §6): pure black modules on a pure
 * white plate with its 4-module quiet zone, the centre 7 × 7 modules cleared
 * (`ticketQrSymbol`, lib/ticket-qr.ts, the same symbol the ticket email's PNG
 * draws) and the brand's ü drawn in black in its middle 5 × 5, as a nested
 * SVG in the same image. The colours are SVG presentation attributes, never
 * `currentColor` or theme tokens, so no theme or colour scope can tint them.
 *
 * Plate sizes are whole pixels per module for a version 2 symbol (33 modules
 * with the quiet zone), and 40mm in print:
 * - `screen` (the default; the full-screen ticket, made for scanning): 231px
 *   (7px modules) under 375px wide, 264px (8px) from 375px.
 * - `page` (the ticket on the My ticket page): 165px (5px modules) on phones,
 *   where the compact ticket's QR area is 168 wide, and 198px (6px) from 768px.
 *
 * `mark={false}` (the 1201 ticket, whose QR has no centre ü): the plain
 * symbol, nothing cleared and no mark, and no quiet zone of its own (Latte's
 * frame draws the modules to the plate's edge; the ticket's cream paper round
 * it is the quiet zone). Its sizes are `PLAIN_SIZES`: whole pixels per module
 * for the 25-module symbol. The door reads both.
 *
 * Renders nothing for a code that isn't a real ticket code
 * (`TICKET_CODE_PATTERN`), so the stub falls back to the text code alone.
 */
export type TicketQrSize = "screen" | "page";

/** Each size's plate box with the quiet zone (whole pixels per module; see above). */
export const PLATE_SIZES: Record<TicketQrSize, string> = {
  screen: "size-[231px] min-[375px]:size-[264px]",
  page: "size-[165px] md:size-[198px]",
};

/**
 * The plain symbol's sizes (`mark={false}`, no quiet zone: 25 modules): `page` 150px (6px modules; the frame's 160 to
 * the nearest whole-pixel module), `screen` 225px (9px) under 375px wide and 250px (10px) from 375px. Also the size
 * of the placeholder a locked ticket shows in the QR's place (FullTicket).
 */
export const PLAIN_SIZES: Record<TicketQrSize, string> = {
  screen: "size-56.25 min-[375px]:size-62.5",
  page: "size-37.5",
};

export default function TicketQr({ code, size = "screen", mark = true }: { code: string; size?: TicketQrSize; mark?: boolean }) {
  const symbol = mark ? ticketQrSymbol(code) : null;
  const matrix = symbol?.matrix ?? (mark ? null : ticketQrMatrix(code));
  if (!matrix) return null;
  const { d, size: side } = ticketQrSvgPath(matrix);
  // The plain symbol drops its quiet zone: the view box crops to the modules.
  const inset = mark ? 0 : QR_QUIET_ZONE_MODULES;
  const shown = side - inset * 2;
  return (
    <div className={`${mark ? PLATE_SIZES[size] : PLAIN_SIZES[size]} shrink-0 print:size-[40mm]`} style={PLATE_STYLE}>
      <svg
        viewBox={`${inset} ${inset} ${shown} ${shown}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label={ticketQrLabel(code)}
        className="block size-full"
      >
        <rect width={side} height={side} fill="#ffffff" />
        <path d={d} fill="#000000" data-qr="modules" />
        {symbol && (
          <svg
            x={symbol.mark.start + QR_QUIET_ZONE_MODULES}
            y={symbol.mark.start + QR_QUIET_ZONE_MODULES}
            width={symbol.mark.size}
            height={symbol.mark.size}
            viewBox={U_MARK.viewBox}
            shapeRendering="geometricPrecision"
            aria-hidden="true"
            data-qr="mark"
          >
            {U_MARK.paths.map((p) => (
              <path key={p} d={p} fill="#000000" />
            ))}
          </svg>
        )}
      </svg>
    </div>
  );
}

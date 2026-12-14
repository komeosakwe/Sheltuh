import { QR_LOGO_MARK_MODULES, QR_QUIET_ZONE_MODULES, ticketQrMatrix, ticketQrSymbol } from "@/lib/ticket-qr";
import { encodeBitmapPng } from "./png";
import { TICKET_QR_MARK } from "./ticket-qr-mark";

/**
 * The ticket QR as a PNG, for the ticket email (docs/design/ticket-email.md
 * §6): the symbol from `ticketQrSymbol` (level H, version 2, its centre 7 x 7
 * modules cleared), its 4-module quiet zone, and the brand's ü composited
 * into the centre 5 x 5 modules, black on white, as part of the image (never
 * an overlay a mail client could drop).
 *
 * The ü is the bitmap scripts/render-ticket-qr-mark.ts rasterised from
 * public/brand/sheltuh-u.svg with sharp (lib/server/ticket-qr-mark.ts), so
 * the compositing here is synchronous and the email is built in one pass, as
 * it always has been. Every pixel is pure black or pure white (a 1-bit PNG,
 * lib/server/png.ts), so there's no grey edge for a scanner to misread; the
 * PNG is drawn at 2x the size it's shown at, so the mark looks smooth.
 *
 * tests/ticket-qr-decode.test.tsx decodes these images with ZXing at every
 * size they're shown at.
 */

/** A ticket QR's width in modules: version 2 (25) plus the 4-module quiet zone each side. */
export const TICKET_QR_MODULES = 25 + QR_QUIET_ZONE_MODULES * 2;

/** Pixels a module in the PNG: 33 modules x 16 = 528 px, shown at 264 (8 px) or 231 (7 px). */
export const TICKET_QR_PNG_PX_PER_MODULE = 16;

if (TICKET_QR_MARK.side !== QR_LOGO_MARK_MODULES * TICKET_QR_PNG_PX_PER_MODULE) {
  throw new Error("lib/server/ticket-qr-mark.ts is out of date: rerun scripts/render-ticket-qr-mark.ts");
}

const MARK_BITS = Buffer.from(TICKET_QR_MARK.bitsBase64, "base64");

/** Whether pixel (x, y) of the ü bitmap is black. */
function markPixel(x: number, y: number): boolean {
  const i = y * TICKET_QR_MARK.side + x;
  return (MARK_BITS[i >> 3] & (0x80 >> (i & 7))) !== 0;
}

/** A ticket QR image: the PNG and its width (= height) in modules, quiet zone included. */
export interface TicketQrPng {
  png: Buffer;
  /** 33 for a version 2 symbol: 25 modules plus 4 each side. */
  modules: number;
}

/**
 * The poster ticket's QR (the 1201 ticket, as the site's FullTicket draws it with `mark={false}`): the plain
 * symbol (ticketQrMatrix: nothing cleared, no ü), on its own white square with a 16px white margin (the ticket
 * email's dark-mode rules: an image is never recoloured, so it scans in light and dark mode alike). Shown at 6px a
 * module (150px of code, 182px with the margin) and drawn at 3x, so it stays sharp at 2x and 3x.
 */
export const POSTER_QR_SHOWN_PX_PER_MODULE = 6;
/** The white margin round the poster QR, in shown pixels. */
export const POSTER_QR_MARGIN_PX = 16;
/** The poster QR PNG's pixels per shown pixel. */
export const POSTER_QR_SCALE = 3;
/** The poster QR's shown width (= height): 25 modules at 6px plus the margin both sides. */
export const POSTER_QR_SHOWN_PX = 25 * POSTER_QR_SHOWN_PX_PER_MODULE + POSTER_QR_MARGIN_PX * 2;

/** The poster ticket's QR as a PNG (no centre mark, 16px white margin, at 3x: 546 x 546), or null for a code that isn't a real one. */
export function ticketPosterQrPng(code: string): { png: Buffer; side: number } | null {
  const matrix = ticketQrMatrix(code);
  if (!matrix) return null;
  if (matrix.length !== 25) throw new Error("A ticket QR is always version 2.");
  const modulePx = POSTER_QR_SHOWN_PX_PER_MODULE * POSTER_QR_SCALE;
  const margin = POSTER_QR_MARGIN_PX * POSTER_QR_SCALE;
  const side = matrix.length * modulePx + margin * 2;
  const png = encodeBitmapPng(side, side, (px, py) => {
    const mx = Math.floor((px - margin) / modulePx);
    const my = Math.floor((py - margin) / modulePx);
    return px >= margin && py >= margin && my < matrix.length && mx < matrix.length && matrix[my][mx];
  });
  return { png, side };
}

/** The ticket's QR as a PNG with the ü in its centre, or null for a code that isn't a real one. */
export function ticketQrPng(code: string): TicketQrPng | null {
  const symbol = ticketQrSymbol(code);
  if (!symbol) return null;
  const { matrix, mark } = symbol;
  const scale = TICKET_QR_PNG_PX_PER_MODULE;
  const quiet = QR_QUIET_ZONE_MODULES;
  const modules = matrix.length + quiet * 2;
  if (modules !== TICKET_QR_MODULES) throw new Error("A ticket QR is always version 2.");
  const side = modules * scale;
  const markFrom = (mark.start + quiet) * scale;
  const markTo = markFrom + TICKET_QR_MARK.side;
  const png = encodeBitmapPng(side, side, (px, py) => {
    if (px >= markFrom && px < markTo && py >= markFrom && py < markTo) return markPixel(px - markFrom, py - markFrom);
    const mx = Math.floor(px / scale) - quiet;
    const my = Math.floor(py / scale) - quiet;
    return my >= 0 && my < matrix.length && mx >= 0 && mx < matrix.length && matrix[my][mx];
  });
  return { png, modules };
}

import { ticketQrMatrix } from "@/lib/ticket-qr";
import { encodeBitmapPng } from "./png";

/**
 * The ticket email's QR as a PNG (the 1201 poster ticket, as the site's
 * FullTicket draws it with `mark={false}`): the plain symbol (ticketQrMatrix:
 * level H, version 2, nothing cleared, no ü) on its own white square, as
 * part of the image (never an overlay a mail client could drop). The white
 * margin is the QR quiet zone, 4 modules (24px shown), and it's what keeps
 * the code scannable in dark mode: mail clients recolour cells, never images.
 * Every pixel is pure black or pure white (a 1-bit PNG, lib/server/png.ts),
 * so there's no grey edge for a scanner to misread. Shown at 6px a module
 * (150px of code, 198px with the margin) and drawn at 3x, so it stays sharp
 * at 2x and 3x.
 *
 * Emails sent before Dec 2026 carried the earlier QR with the ü in its
 * centre; their codes still scan (the door reads the code, not the image).
 * tests/ticket-qr-decode.test.tsx decodes these images with ZXing at every
 * size they're shown at.
 */
export const POSTER_QR_SHOWN_PX_PER_MODULE = 6;
/** The white margin round the poster QR, in shown pixels: the 4-module quiet zone. */
export const POSTER_QR_MARGIN_PX = 4 * POSTER_QR_SHOWN_PX_PER_MODULE;
/** The poster QR PNG's pixels per shown pixel. */
export const POSTER_QR_SCALE = 3;
/** The poster QR's shown width (= height): 25 modules at 6px plus the margin both sides (198). */
export const POSTER_QR_SHOWN_PX = 25 * POSTER_QR_SHOWN_PX_PER_MODULE + POSTER_QR_MARGIN_PX * 2;

/** The poster ticket's QR as a PNG (no centre mark, 24px white margin, at 3x: 594 x 594), or null for a code that isn't a real one. */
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

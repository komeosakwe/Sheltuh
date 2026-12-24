import { ticketQrMatrix } from "@/lib/ticket-qr";
import { encodeBitmapPng } from "./png";

/**
 * The ticket email's QR as a PNG: the plain symbol (ticketQrMatrix: level H,
 * version 2, nothing cleared, no ü) on its own white ground, as part of the
 * image (never an overlay a mail client could drop). That white is what keeps
 * the code scannable in dark mode: mail clients recolour cells, never images.
 * Every pixel is pure black or pure white (a 1-bit PNG, lib/server/png.ts), so
 * there's no grey edge for a scanner to misread.
 *
 * The black squares are shown 176px across, as the owner's design draws them
 * (docs/design/ticket-email.md). The white round them is the gaps the design
 * leaves on its ticket: 4 modules (28px) each side, 24px above and 17px below,
 * where the code is printed. On the white ticket the quiet zone carries on past
 * the image. Drawn at 3x (21px a module), so it stays sharp at 2x and 3x.
 *
 * tests/ticket-qr-decode.test.tsx decodes these images with ZXing at every
 * size they're shown at, on a white and on a black ground.
 */
const MODULES = 25;
/** The PNG's own grid, before the 3x: 7px a module. */
export const POSTER_QR_PX_PER_MODULE = 7;
/** The white round the code, on the same grid. */
export const POSTER_QR_MARGIN = { top: 24, side: 28, bottom: 17 } as const;
/** The PNG's pixels per grid pixel. */
export const POSTER_QR_SCALE = 3;
const GRID_WIDTH = MODULES * POSTER_QR_PX_PER_MODULE + POSTER_QR_MARGIN.side * 2;
const GRID_HEIGHT = MODULES * POSTER_QR_PX_PER_MODULE + POSTER_QR_MARGIN.top + POSTER_QR_MARGIN.bottom;
/** The size it's shown at, white included: the 231 x 216 grid a hair larger, so the code itself is 176px. */
export const POSTER_QR_SHOWN = { width: 232, height: 217 } as const;

/** A ticket's QR as a PNG (693 x 648), or null for a code that isn't a real one. */
export function ticketPosterQrPng(code: string): { png: Buffer; width: number; height: number } | null {
  const matrix = ticketQrMatrix(code);
  if (!matrix) return null;
  if (matrix.length !== MODULES) throw new Error("A ticket QR is always version 2.");
  const modulePx = POSTER_QR_PX_PER_MODULE * POSTER_QR_SCALE;
  const left = POSTER_QR_MARGIN.side * POSTER_QR_SCALE;
  const top = POSTER_QR_MARGIN.top * POSTER_QR_SCALE;
  const width = GRID_WIDTH * POSTER_QR_SCALE;
  const height = GRID_HEIGHT * POSTER_QR_SCALE;
  const png = encodeBitmapPng(width, height, (px, py) => {
    const mx = Math.floor((px - left) / modulePx);
    const my = Math.floor((py - top) / modulePx);
    return mx >= 0 && my >= 0 && my < matrix.length && mx < matrix.length && matrix[my][mx];
  });
  return { png, width, height };
}

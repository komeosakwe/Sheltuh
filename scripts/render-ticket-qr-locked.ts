/**
 * Draws public/email/ticket/qr-locked.png: the ticket-offer email's QR
 * placeholder (docs/architecture.md, "Ticket transfers"; Latte's "Ticket
 * received" frame), shown at 200 x 200 and drawn at 2x (400 x 400).
 *
 *   node --import tsx scripts/render-ticket-qr-locked.ts
 *
 * A QR-like pattern already faded to about 12% (#E0E0E0 on white, since
 * Outlook ignores opacity): the three finder squares and a fixed
 * pseudo-random scatter of modules. It is decorative only and is not a QR
 * code: the format, timing and data areas are noise, so no reader decodes it
 * (tests/server/ticket-transfer-emails.test.ts reads it with ZXing to check).
 * Deterministic; nothing is fetched.
 *
 * Also public/email/ticket/qr-locked-lock.png, the 1201 ticket's version
 * (Figma "Ticket received", 769:12323): the same pattern with no white
 * ground (the ticket's cream shows through; modules #D9D5C5), a white lock tile in the
 * middle (1.5px black outline, radius 8, a padlock), shown at 160 x 160 and
 * drawn at 2x. qr-locked.png stays as it was: emails already sent load it.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const MODULES = 25;
const PX = 16; // 2x of 8 px a module
const FADED = "#E0E0E0";

/** The lock variant's modules: Figma's (769:12323), black at about 15% on the ticket's cream. */
const FADED_ON_CREAM = "#D9D5C5";

function finder(x: number, y: number, ink = FADED, ground = "#FFFFFF"): string {
  const at = (mx: number, my: number, size: number) => `<rect x="${mx * PX}" y="${my * PX}" width="${size * PX}" height="${size * PX}"`;
  return (
    `${at(x, y, 7)} fill="${ink}"/>` +
    `${at(x + 1, y + 1, 5)} fill="${ground}"/>` +
    `${at(x + 2, y + 2, 3)} fill="${ink}"/>`
  );
}

function inFinder(x: number, y: number): boolean {
  const near = (fx: number, fy: number) => x >= fx - 1 && x <= fx + 7 && y >= fy - 1 && y <= fy + 7;
  return near(0, 0) || near(MODULES - 7, 0) || near(0, MODULES - 7);
}

/** The finder squares' ink and ground: the lock variant's ground is the ticket's cream (#FFFAE7). */
function finderInk(lock: boolean): [string, string] {
  return lock ? [FADED_ON_CREAM, "#FFFAE7"] : [FADED, "#FFFFFF"];
}

function svg(lock = false): string {
  // A small linear congruential generator: the same scatter every run.
  let seed = 0x5eed1120;
  const next = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 0x100000000;
  };
  const cells: string[] = [];
  for (let y = 0; y < MODULES; y++) {
    for (let x = 0; x < MODULES; x++) {
      const on = next() < 0.45;
      if (on && !inFinder(x, y)) cells.push(`<rect x="${x * PX}" y="${y * PX}" width="${PX}" height="${PX}" fill="${lock ? FADED_ON_CREAM : FADED}"/>`);
    }
  }
  const side = MODULES * PX;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 ${side} ${side}">` +
    (lock ? "" : `<rect width="${side}" height="${side}" fill="#FFFFFF"/>`) +
    (lock ? `<g shape-rendering="crispEdges">` : "") +
    finder(0, 0, ...finderInk(lock)) +
    finder(MODULES - 7, 0, ...finderInk(lock)) +
    finder(0, MODULES - 7, ...finderInk(lock)) +
    cells.join("") +
    (lock ? "</g>" : "") +
    (lock ? lockTile(side) : "") +
    `</svg>`
  );
}

/** The lock tile, centred: 46 x 46 shown (the pattern is 400 units for 160px: 2.5 units a pixel), a 24px padlock. */
function lockTile(side: number): string {
  const u = 2.5;
  const tile = 46 * u;
  const at = (side - tile) / 2;
  const c = side / 2;
  const stroke = 1.5 * u;
  // The padlock (24px icon, lucide's "lock" proportions): a rounded body and its shackle.
  const k = u; // icon units: 1 = 1px
  const ix = c - 12 * k;
  const iy = c - 12 * k;
  return (
    `<rect x="${at + stroke / 2}" y="${at + stroke / 2}" width="${tile - stroke}" height="${tile - stroke}" rx="${8 * u}" fill="#FFFFFF" stroke="#000000" stroke-width="${stroke}"/>` +
    `<rect x="${ix + 3 * k}" y="${iy + 11 * k}" width="${18 * k}" height="${11 * k}" rx="${2 * k}" fill="none" stroke="#000000" stroke-width="${2 * k}"/>` +
    `<path d="M ${ix + 7 * k} ${iy + 11 * k} V ${iy + 7 * k} a ${5 * k} ${5 * k} 0 0 1 ${10 * k} 0 V ${iy + 11 * k}" fill="none" stroke="#000000" stroke-width="${2 * k}" stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

async function main() {
  const png = await sharp(Buffer.from(svg())).png({ compressionLevel: 9, palette: true }).toBuffer();
  writeFileSync(path.join(process.cwd(), "public/email/ticket/qr-locked.png"), png);
  // Drawn straight at 320 (2x of 160): the 400-unit pattern scaled by the SVG itself, no resampling.
  const at320 = svg(true).replace(/width="(\d+)" height="\1" viewBox/, 'width="320" height="320" viewBox');
  const locked = await sharp(Buffer.from(at320)).png({ compressionLevel: 9 }).toBuffer();
  writeFileSync(path.join(process.cwd(), "public/email/ticket/qr-locked-lock.png"), locked);
}

void main();

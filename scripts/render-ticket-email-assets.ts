/**
 * Draws the ticket email's small images (docs/design/ticket-email.md §4–§5)
 * with sharp, from SVG written here, at 2x the size they're shown at:
 *
 *   public/email/ticket/stripes-112.png   the card's corner stripes, desktop: 112 x 14 (224 x 28)
 *   public/email/ticket/stripes-72.png    the same, phone: 72 x 14 (144 x 28)
 *   public/email/ticket/notch-left.png    the perforation's half-discs, 12 x 24 (24 x 48),
 *   public/email/ticket/notch-right.png   flat edge against the orange border
 *   public/email/ticket/calendar.png      the info rows' icons, 20 x 20 (40 x 40),
 *   public/email/ticket/pin.png           black, 1.5 px strokes, round caps,
 *   public/email/ticket/info.png          on a transparent ground (the emails sent before Dec 2026 load these)
 *   public/email/ticket/calendar-tile.png the same icons on their own grey tile (#F2F1EE, 40 x 40, radius 10;
 *   public/email/ticket/pin-tile.png      80 x 80), the tile part of the image: a client's dark mode never
 *   public/email/ticket/info-tile.png     recolours an image, so the black icon stays on its light tile
 *   public/email/ticket/wordmark.png      the uppercase wordmark, Signal Orange on transparent, 106 x 24 (212 x 48)
 *   public/email/ticket/{apple,google}-wallet-badge@2x.png / @3x.png   the vendors' official "Add to … Wallet"
 *                                         badges, rasterised unmodified from public/wallet/badges/
 *                                         (lib/wallet-badges.ts) at 2x and 3x the 174 px width both are
 *                                         shown at (348 / 522 px wide), each at its own proportions,
 *                                         transparent outside the badge
 *   lib/server/email-ticket-wordmark.ts   the wordmark's bytes as base64 (attached inline, cid:)
 *
 *   node --import tsx scripts/render-ticket-email-assets.ts
 *
 * The stripes are 45° bars of Signal Orange (#FF4800), 9 px wide on an
 * 18 px pitch, a bar starting every 18 px along the top edge, clipped to
 * their box: as measured from the design images (154.webp / 155.webp at
 * 600 / 375 px, 19 Nov).
 * Hosted from the site's own origin (lib/server/email-ticket-layout.ts);
 * all are decorative (alt=""), and each has its size set in the markup, so a
 * blocked image keeps the layout. Rerun only when a drawing changes; the
 * output is deterministic for a given sharp build. Nothing is fetched.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { WALLET_BADGE_EMAIL_WIDTH, WALLET_BADGES } from "../lib/wallet-badges";

const root = process.cwd();
const OUT = path.join(root, "public/email/ticket");
const SIGNAL = "#FF4800";
const INK = "#000000";
const SCALE = 2;

/** 45° stripes clipped to `width` x `height` (CSS px), first bar's foot `offset` px in. */
function stripesSvg(width: number, height: number, offset = 4, bar = 9, pitch = 18): string {
  const bars: string[] = [];
  for (let foot = offset - pitch * 2; foot < width + height; foot += pitch) {
    bars.push(`<polygon points="${foot},${height} ${foot + bar},${height} ${foot + bar + height},0 ${foot + height},0"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width * SCALE}" height="${height * SCALE}" viewBox="0 0 ${width} ${height}"><g fill="${SIGNAL}">${bars.join("")}</g></svg>`;
}

/** A half-disc 12 x 24: `left` has its flat edge on the left (the card's left border). */
function notchSvg(side: "left" | "right"): string {
  const cx = side === "left" ? 0 : 12;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${12 * SCALE}" height="${24 * SCALE}" viewBox="0 0 12 24"><rect width="12" height="24" fill="#FFFFFF"/><circle cx="${cx}" cy="12" r="12" fill="${SIGNAL}"/></svg>`;
}

/** A 20 x 20 line icon from 24-unit-grid shapes. */
function iconSvg(shapes: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${20 * SCALE}" height="${20 * SCALE}" viewBox="0 0 24 24" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>`;
}

/** The tile's grey (surface/muted, KIT.surface). */
const TILE = "#F2F1EE";

/** An icon centred on its 40 x 40 grey tile (radius 10), drawn into the image, so client dark mode can't lose it. */
function tileSvg(shapes: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${40 * SCALE}" height="${40 * SCALE}" viewBox="0 0 40 40">` +
    `<rect width="40" height="40" rx="10" fill="${TILE}"/>` +
    `<g transform="translate(10 10) scale(${20 / 24})" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${shapes}</g>` +
    `</svg>`
  );
}

/**
 * The icons' shapes, for the plain icons and the tiles. Strokes are 1.8 units
 * of the 24-unit grid: 1.5 px at the shown 20 px. Drawn here (no icon set's
 * paths): a calendar with its rings and a day, a map pin, an "i" in a circle.
 */
const ICON_SHAPES: Record<string, string> = {
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/><rect x="7" y="13" width="4" height="4" rx="0.5"/>',
  pin: '<path d="M12 21.5s7-6.2 7-11.5a7 7 0 1 0-14 0c0 5.3 7 11.5 7 11.5z"/><circle cx="12" cy="10" r="2.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.6" r="0.4" fill="#000000"/>',
};

const ICONS: Record<string, string> = Object.fromEntries(Object.entries(ICON_SHAPES).map(([name, shapes]) => [name, iconSvg(shapes)]));
const TILES: Record<string, string> = Object.fromEntries(Object.entries(ICON_SHAPES).map(([name, shapes]) => [name, tileSvg(shapes)]));

const png = (svg: string) => sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: false }).toBuffer();

async function main() {
  mkdirSync(OUT, { recursive: true });
  const files: [string, Buffer][] = [
    ["stripes-112.png", await png(stripesSvg(112, 14))],
    ["stripes-72.png", await png(stripesSvg(72, 14))],
    ["notch-left.png", await png(notchSvg("left"))],
    ["notch-right.png", await png(notchSvg("right"))],
    ...(await Promise.all(Object.entries(ICONS).map(async ([name, svg]) => [`${name}.png`, await png(svg)] as [string, Buffer]))),
    ...(await Promise.all(Object.entries(TILES).map(async ([name, svg]) => [`${name}-tile.png`, await png(svg)] as [string, Buffer]))),
  ];

  // The wordmark: the official SVG in Signal Orange on a transparent ground (the brand's email wordmark).
  // No plate: orange reads on the white page (3.4:1, a logo's mark) and on the dark page a client
  // that forces dark mode paints behind it, where an opaque white plate would show as a white box. The mail
  // client blends the edges' alpha onto whatever is behind, so they stay clean on either.
  const wordmark = readFileSync(path.join(root, "public/brand/sheltuh-wordmark.svg"), "utf8")
    .replace(/fill="currentColor"/, `fill="${SIGNAL}"`)
    .replace("<svg ", `<svg width="${106 * SCALE}" height="${24 * SCALE}" preserveAspectRatio="xMidYMid meet" `);
  const wordmarkPng = await sharp(Buffer.from(wordmark)).png({ compressionLevel: 9 }).toBuffer();
  files.push(["wordmark.png", wordmarkPng]);

  // The vendors' official wallet badges, rasterised exactly as drawn (no recolouring, cropping or redrawing):
  // each SVG rendered straight at the density that makes it 348 / 522 px wide (2x / 3x the 174 px both are
  // shown at), at its own proportions (so Apple's comes out taller), its transparent corners kept, for email
  // clients that can't show SVG.
  for (const [provider, file] of Object.entries(WALLET_BADGES)) {
    const svg = readFileSync(path.join(root, "public", file.src));
    for (const scale of [2, 3]) {
      const wide = WALLET_BADGE_EMAIL_WIDTH * scale;
      const bytes = await sharp(svg, { density: (72 * wide) / file.width }).png({ compressionLevel: 9 }).toBuffer();
      const { width, height } = await sharp(bytes).metadata();
      if (width !== wide || Math.abs((height ?? 0) - (wide * file.height) / file.width) > 1) throw new Error(`${file.src} at ${scale}x is ${width} x ${height}`);
      files.push([`${provider}-wallet-badge@${scale}x.png`, bytes]);
    }
  }

  for (const [name, bytes] of files) {
    writeFileSync(path.join(OUT, name), bytes);
    console.log(`public/email/ticket/${name}: ${bytes.length} bytes`);
  }
  writeFileSync(
    path.join(root, "lib/server/email-ticket-wordmark.ts"),
    `// Generated by scripts/render-ticket-email-assets.ts from public/brand/sheltuh-wordmark.svg. Don't edit by hand.

/**
 * The uppercase wordmark in Signal Orange (${SIGNAL}) on transparent, as a PNG at 2x (212 x 48 px), for the ticket email's header
 * (shown at 106 x 24) and footer (88 x 20). Byte-for-byte public/email/ticket/wordmark.png.
 */
export const TICKET_EMAIL_WORDMARK = {
  displayWidth: 106,
  displayHeight: 24,
  pngBase64:
    "${wordmarkPng.toString("base64")}",
} as const;
`,
  );
  console.log("lib/server/email-ticket-wordmark.ts written");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});

// Draws the app icon, the Android adaptive icon and the splash image from the supplied Ü artwork
// (public/brand/sheltuh-u-upper.svg, the wordmark's own Ü), never a retyped letter, into assets/images/. Run it again whenever the artwork or
// the layout below changes, and commit the PNGs: `node scripts/make-icons.mjs` (mobile/README.md, "Icon and splash").
//
// Chromium (Playwright) rasterises the SVG onto a canvas; the PNGs are encoded here, so the store icons are plain
// RGB (colour type 2: the App Store refuses an icon with an alpha channel) and the Android layers RGBA.
// Playwright isn't one of the app's dependencies: it's resolved from the machine (NODE_PATH, or `npm i -g playwright`).
import { Buffer } from "node:buffer";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const MOBILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(MOBILE, "assets/images");

/** The brand's four colours (docs/design/brand-guidelines.md). Nothing else goes in an icon. */
export const BLACK = "#000000";
export const WHITE = "#FFFFFF";
export const CREAM = "#FFFAE7";
export const SIGNAL = "#FF4800";

const U_SVG = readFileSync(path.join(MOBILE, "../public/brand/sheltuh-u-upper.svg"), "utf8");
const FONT_BOLD = readFileSync(path.join(MOBILE, "assets/fonts/InstrumentSans-Bold.ttf")).toString("base64");

/** The Ü's viewBox, and the width of its two dots (the clear space the guidelines ask for on every side). */
const [, , U_W, U_H] = U_SVG.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
const DOTS_W = 550.99 - 515.48;
/** The clear space around a Ü drawn `height` tall. */
const clear = (height) => (DOTS_W / U_H) * height;

/** The Ü in one brand colour: only `currentColor` changes, the artwork itself is untouched. */
const uIn = (colour) => U_SVG.replace('fill="currentColor"', `fill="${colour}"`);

/**
 * Each image: its size, whether it may be transparent, and what's drawn on it. Sizes are in pixels on a 1024 canvas.
 * - iOS: the Ü is 568 tall (55%), so the dots' width of clear space fits inside the square on every side and the
 *   mark sits well inside Apple's rounded mask.
 * - Android adaptive: 108dp layers whose visible circle is 72dp (683px here) and safe zone 66dp (626px). The Ü
 *   is 384 tall: its corners are well inside the safe zone and its clear space inside the visible circle.
 * - Splash: the Ü nearly fills a square; expo-splash-screen draws it `imageWidth` wide (and Android 12+ crops to
 *   a circle of two thirds of its 288dp canvas, which a 144dp-tall Ü clears).
 * - Development ("Sheltüh Dev"): cream with a black Ü and a signal-orange DEV band, so it's never taken for the
 *   store app.
 */
const ICON_U = 568;
const ADAPTIVE_U = 384;
const DEV_ICON_U = 460;
const DEV_ADAPTIVE_U = 260;

export const IMAGES = [
  { file: "icon.png", size: 1024, opaque: true, background: BLACK, u: { colour: SIGNAL, height: ICON_U } },
  {
    file: "icon-dev.png",
    size: 1024,
    opaque: true,
    background: CREAM,
    // The band sits below the Ü's clear space (Ü centred at 422: 192 to 652, clear space to 817; band from 844).
    u: { colour: BLACK, height: DEV_ICON_U, centreY: 422 },
    band: { top: 844, height: 180, colour: SIGNAL, text: "DEV", textColour: BLACK, fontSize: 112 },
  },
  { file: "adaptive-icon.png", size: 1024, opaque: false, u: { colour: SIGNAL, height: ADAPTIVE_U } },
  { file: "adaptive-icon-monochrome.png", size: 1024, opaque: false, u: { colour: WHITE, height: ADAPTIVE_U } },
  {
    file: "adaptive-icon-dev.png",
    size: 1024,
    opaque: false,
    u: { colour: BLACK, height: DEV_ADAPTIVE_U, centreY: 420 },
    pill: { centreY: 682, width: 180, height: 70, colour: SIGNAL, text: "DEV", textColour: BLACK, fontSize: 48 },
  },
  {
    file: "adaptive-icon-monochrome-dev.png",
    size: 1024,
    opaque: false,
    u: { colour: WHITE, height: DEV_ADAPTIVE_U, centreY: 420 },
    // A themed icon is one colour: the DEV letters are cut out of the pill.
    pill: { centreY: 682, width: 180, height: 70, colour: WHITE, text: "DEV", knockout: true, fontSize: 48 },
  },
  { file: "splash.png", size: 576, opaque: false, u: { colour: SIGNAL, height: 560 } },
  { file: "splash-dev.png", size: 576, opaque: false, u: { colour: BLACK, height: 560 } },
];

// --- PNG encoding (no dependency: zlib and a CRC) ---

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A PNG from RGBA pixels: RGB (colour type 2) when `opaque`, else RGBA (6). */
export function encodePng(rgba, width, height, opaque) {
  const channels = opaque ? 3 : 4;
  const rows = Buffer.alloc((width * channels + 1) * height);
  let at = 0;
  for (let y = 0; y < height; y++) {
    rows[at++] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (opaque && rgba[i + 3] !== 255) throw new Error(`Pixel ${x},${y} isn't opaque in an icon that must be.`);
      for (let c = 0; c < channels; c++) rows[at++] = rgba[i + c];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = opaque ? 2 : 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// --- Drawing, in the browser ---

/** Runs in Chromium: draws one image on a canvas and returns its RGBA pixels, base64. */
async function drawInPage({ spec, svg, uW, uH, font }) {
  const face = new FontFace("Instrument Sans Bold", Uint8Array.from(atob(font), (c) => c.charCodeAt(0)));
  await face.load();
  document.fonts.add(face);

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = spec.size;
  const ctx = canvas.getContext("2d");
  if (spec.background) {
    ctx.fillStyle = spec.background;
    ctx.fillRect(0, 0, spec.size, spec.size);
  }

  const image = new Image();
  image.src = `data:image/svg+xml;base64,${btoa(svg)}`;
  await image.decode();
  const height = spec.u.height;
  const width = (uW / uH) * height;
  const centreY = spec.u.centreY ?? spec.size / 2;
  ctx.drawImage(image, (spec.size - width) / 2, centreY - height / 2, width, height);

  const label = (text, colour, size, cx, cy, knockout) => {
    ctx.save();
    if (knockout) ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = colour ?? "#000000";
    ctx.font = `${size}px "Instrument Sans Bold"`;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    // Centre the capitals optically: the cap height, not the em box.
    const m = ctx.measureText(text);
    ctx.fillText(text, cx, cy + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
    ctx.restore();
  };
  if (spec.band) {
    const b = spec.band;
    ctx.fillStyle = b.colour;
    ctx.fillRect(0, b.top, spec.size, b.height);
    label(b.text, b.textColour, b.fontSize, spec.size / 2, b.top + b.height / 2);
  }
  if (spec.pill) {
    const p = spec.pill;
    ctx.fillStyle = p.colour;
    ctx.beginPath();
    ctx.roundRect((spec.size - p.width) / 2, p.centreY - p.height / 2, p.width, p.height, p.height / 2);
    ctx.fill();
    label(p.text, p.textColour, p.fontSize, spec.size / 2, p.centreY, p.knockout);
  }

  const { data } = ctx.getImageData(0, 0, spec.size, spec.size);
  let binary = "";
  for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Playwright isn't an app dependency: found through NODE_PATH or the normal lookup, else npm's global folder. */
function loadPlaywright() {
  const load = (req) => ({ ...req("playwright"), cli: path.join(path.dirname(req.resolve("playwright/package.json")), "cli.js") });
  try {
    return load(createRequire(import.meta.url));
  } catch {
    try {
      const globalRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
      return load(createRequire(path.join(globalRoot, "noop.js")));
    } catch {
      throw new Error(
        "make-icons needs Playwright on this machine: `npm i -g playwright`, then run the script: if Chromium is missing, it prints the install command for that same Playwright. It isn't an app dependency.",
      );
    }
  }
}

async function main() {
  const { chromium, cli } = loadPlaywright();
  // The browser must match the Playwright found above, so install it through that same copy.
  const browser = await chromium.launch().catch((error) => {
    throw new Error(`Couldn't start Chromium. Install it for this Playwright once: node ${JSON.stringify(cli)} install chromium`, { cause: error });
  });
  try {
    const page = await browser.newPage();
    await page.setContent("<!doctype html><html><body></body></html>");
    mkdirSync(OUT, { recursive: true });
    for (const spec of IMAGES) {
      const pixels = await page.evaluate(drawInPage, { spec, svg: uIn(spec.u.colour), uW: U_W, uH: U_H, font: FONT_BOLD });
      const png = encodePng(Buffer.from(pixels, "base64"), spec.size, spec.size, spec.opaque);
      writeFileSync(path.join(OUT, spec.file), png);
      console.log(`assets/images/${spec.file}  ${spec.size}x${spec.size} ${spec.opaque ? "RGB" : "RGBA"}`);
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`Clear space around the store icon's Ü: ${Math.round(clear(ICON_U))}px of ${(1024 - ICON_U) / 2}px.`);
  await main();
}

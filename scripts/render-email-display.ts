/**
 * Renders the emails' Bootzy lines and marks as PNGs, to the owner's Dec 2026
 * email designs. Bootzy is never live text in an email (brand supplement
 * §1.2): the licensed face isn't embedded, and most clients wouldn't load it,
 * so each line ships as a 2x PNG with plain-words alt text.
 *
 *   node --import tsx scripts/render-email-display.ts
 *
 * Writes:
 *   public/email/headline/<name>.png   each headline, black on white, 2x
 *   public/email/headline/dots.png     the two-dot mark (public/brand/sheltuh-dots.svg)
 *   public/email/headline/wordmark.png the black wordmark (public/brand/sheltuh-wordmark.svg), for the
 *                                      Supabase auth templates, which can't attach an inline image
 *   public/email/display/band-*.png    the bands (black on orange), 2x
 *   lib/server/email-display.ts        their paths, shown sizes and alt text, and the wordmark inline
 *
 * Every image has its own white ground, never a transparent one: a client that
 * forces dark mode recolours cells, not images, and black on transparent would
 * vanish there.
 *
 * Headlines: Bootzy with the designs' 0.035em of tracking, wrapped at the
 * column (520): 64px for a short line, 52 for a two-line one, 48 for three, 44
 * for the admin emails. Cropped to the ink on the left, so the letters line up
 * with the text under them. The bands have the site's own spacing
 * (--display-tracking, app/globals.css).
 *
 * The emails already sent, and any auth template already pasted into Supabase,
 * load public/email/display/<name>.png (the earlier headlines, wordmark and
 * ticket strip): keep those files, and never overwrite a published one with a
 * different picture.
 *
 * Rerun when a line changes. Uses Playwright's Chromium and sharp; nothing is
 * fetched: the font is app/fonts/bootzy/Bootzy-Regular.woff2.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";

const root = process.cwd();
const PINNED_CHROMIUM = "/opt/pw-browsers/chromium";
const SCALE = 2;
const font = readFileSync(path.join(root, "app/fonts/bootzy/Bootzy-Regular.woff2")).toString("base64");
/** The site's Bootzy letter spacing, for the bands. The headlines have the email designs' own (TRACKING). */
const tracking = /--display-tracking:\s*([^;]+);/.exec(readFileSync(path.join(root, "app/globals.css"), "utf8"))?.[1];
if (!tracking) throw new Error("app/globals.css has no --display-tracking.");

/** The designs' sizes and their line heights. */
const SIZES = { short: [64, 64], two: [52, 54.5], three: [48, 49.5], admin: [44, 45.5] } as const;

/** Headlines: the name, the line as drawn (capitals; it wraps at the column, or where `|` says), the alt text in plain words, the size. */
const HEADLINES: ReadonlyArray<[string, string, string, keyof typeof SIZES]> = [
  // The designs' own.
  ["see-u-there", "SEE Ü THERE.", "See you there.", "short"],
  ["ur-in", "ÜR IN.", "You’re in.", "short"],
  ["confirm-tickets", "CONFIRM YOUR FREE TICKETS", "Confirm your free tickets", "two"],
  ["few-things", "A FEW THINGS TO KNOW. THEN YOU’RE READY TO PUBLISH.", "A few things to know. Then you’re ready to publish.", "three"],
  ["admin-event-submitted", "AN ORGANISER SUBMITTED AN EVENT.", "An organiser submitted an event.", "admin"],
  ["admin-event-published", "AN ORGANISER PUBLISHED AN EVENT", "An organiser published an event", "admin"],
  ["admin-application", "AN ORGANISER APPLICATION IS WAITING FOR REVIEW", "An organiser application is waiting for review", "admin"],
  // The other emails', in the same style.
  ["admin-event-resubmitted", "AN ORGANISER RESUBMITTED AN EVENT.", "An organiser resubmitted an event.", "admin"],
  ["admin-organiser-joined", "AN ORGANISER JOINED WITH A LINK.", "An organiser joined with a link.", "admin"],
  ["youre-in", "YOU’RE IN.", "You’re in.", "short"],
  ["confirm-spot", "CONFIRM|YOUR SPOT.", "Confirm your spot.", "two"],
  ["tickets-back", "TICKETS|ARE BACK.", "Tickets are back.", "two"],
  ["new-events", "NEW EVENTS.", "New events.", "short"],
  ["see-you-there", "SEE YOU THERE.", "See you there.", "short"],
  ["youre-invited", "YOU’RE INVITED.", "You’re invited.", "short"],
  ["find-your-place", "FIND YOUR PLACE.|FIND YOUR PEOPLE.", "Find your place. Find your people.", "two"],
  ["ticket-for-you", "A TICKET|FOR YOU.", "A ticket for you.", "two"],
  ["ticket-sent", "TICKET SENT.", "Ticket sent.", "short"],
  ["ticket-back", "YOUR TICKET|IS BACK.", "Your ticket is back.", "two"],
  ["confirm-email", "CONFIRM|YOUR EMAIL.", "Confirm your email.", "two"],
  ["reset-password", "RESET YOUR|PASSWORD.", "Reset your password.", "two"],
  ["password-changed", "PASSWORD|CHANGED.", "Password changed.", "two"],
  ["thanks-for-applying", "THANKS FOR|APPLYING.", "Thanks for applying.", "two"],
  ["you-make-the-space", "YOU MAKE|THE SPACE.", "You make the space.", "two"],
  ["more-than-tickets", "MORE THAN|TICKETS.", "More than tickets.", "two"],
  ["thats-a-wrap", "THAT’S A WRAP.", "That’s a wrap.", "short"],
  ["great-to-meet-you", "GREAT TO|MEET YOU.", "Great to meet you.", "two"],
  ["not-reserved", "TICKETS|NOT RESERVED.", "Tickets not reserved.", "two"],
  ["ticket-sold", "TICKET SOLD.", "Ticket sold.", "short"],
  ["tickets-sold", "TICKETS SOLD.", "Tickets sold.", "short"],
  ["ticket-booked", "TICKET|BOOKED.", "Ticket booked.", "two"],
  ["tickets-booked", "TICKETS|BOOKED.", "Tickets booked.", "two"],
];

/** Bands: the name, the phrase (repeated on three offset rows, cropped to 600 wide), its alt text, the size. */
const BANDS: ReadonlyArray<[string, string, string, number]> = [
  ["band-tell-a-friend", "TELL A FRIEND", "Tell a friend.", 56],
  ["band-come-as-u-are", "COME AS Ü ARE", "Come as you are.", 60],
];

/** The column the headlines wrap in. */
const COLUMN = 520;
/** The headlines' letter spacing: the owner's Dec 2026 email designs, not the site's --display-tracking. */
const TRACKING = "0.035em";
const BAND_WIDTH = 600;

function shell(body: string): string {
  return `<!DOCTYPE html><html><head><style>@font-face{font-family:B;src:url(data:font/woff2;base64,${font}) format('woff2')}
html,body{margin:0;padding:0}#x{display:inline-block;font-family:B;font-weight:400;letter-spacing:${tracking};font-synthesis:none}</style></head><body>${body}</body></html>`;
}

interface Out {
  name: string;
  path: string;
  width: number;
  height: number;
  alt: string;
}

/** Where the ink is in a PNG (device pixels). */
async function inkBox(png: Buffer): Promise<{ left: number; top: number; right: number; bottom: number }> {
  const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  const box = { left: info.width, top: info.height, right: 0, bottom: 0 };
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      if (data[y * info.width + x] >= 128) continue;
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x + 1);
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y + 1);
    }
  }
  return box;
}

/** A brand SVG in black on white, at `width` x `height` device pixels. */
async function mark(file: string, width: number, height: number): Promise<Buffer> {
  const svg = readFileSync(path.join(root, "public/brand", file), "utf8")
    .replace(/fill="currentColor"/, 'fill="#000000"')
    .replace("<svg ", `<svg width="${width}" height="${height}" preserveAspectRatio="xMinYMid meet" `);
  return sharp(Buffer.from(svg)).flatten({ background: "#ffffff" }).greyscale().png({ compressionLevel: 9 }).toBuffer();
}

async function main() {
  const headlines = path.join(root, "public/email/headline");
  const bands = path.join(root, "public/email/display");
  mkdirSync(headlines, { recursive: true });
  const browser = await chromium.launch(existsSync(PINNED_CHROMIUM) ? { executablePath: PINNED_CHROMIUM } : {});
  const out: Out[] = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 600 }, deviceScaleFactor: SCALE });
    for (const [name, text, alt, step] of HEADLINES) {
      const [size, line] = SIZES[step];
      const words = text.split("|").map((l) => l.replace(/&/g, "&amp;")).join("<br>");
      // Room round the column: the tracking after a line's last letter may hang past it.
      await page.setContent(
        shell(`<div style="background:#fff;padding:20px"><div id="x" style="display:block;width:${COLUMN + 4}px;color:#000;font-size:${size}px;line-height:${line}px;letter-spacing:${TRACKING}">${words}</div></div>`),
      );
      await page.evaluate(() => document.fonts.ready);
      const shot = await page.screenshot();
      const ink = await inkBox(shot);
      // 2px of white above the ink, 3 below and at least 1 on the right, as the designs' images have; even, so the shown size is whole.
      const even = (n: number) => Math.ceil(n / SCALE) * SCALE;
      const width = even(ink.right - ink.left + 2);
      const height = even(ink.bottom - ink.top + 10);
      if (width / SCALE > COLUMN) throw new Error(`${name} is ${width / SCALE}px wide, over ${COLUMN}`);
      const png = await sharp(shot)
        .extract({ left: ink.left, top: ink.top - 4, width, height })
        .greyscale()
        .png({ compressionLevel: 9 })
        .toBuffer();
      writeFileSync(path.join(headlines, `${name}.png`), png);
      out.push({ name, path: `/email/headline/${name}.png`, width: width / SCALE, height: height / SCALE, alt });
    }
    for (const [name, phrase, alt, size] of BANDS) {
      const line = (off: number) =>
        `<div style="white-space:nowrap;margin-left:${off}px;font-size:${size}px;line-height:${Math.round(size * 0.92)}px">${`${phrase} `.repeat(6)}</div>`;
      await page.setContent(
        shell(`<div id="x" style="display:block;width:${BAND_WIDTH}px;overflow:hidden;background:#ff4800;color:#000;padding:18px 0 14px">${line(-12)}${line(-150)}${line(-60)}</div>`),
      );
      await page.evaluate(() => document.fonts.ready);
      const box = (await page.locator("#x").boundingBox())!;
      const height = Math.ceil(box.height);
      await page.screenshot({ path: path.join(bands, `${name}.png`), clip: { x: 0, y: 0, width: BAND_WIDTH, height } });
      out.push({ name, path: `/email/display/${name}.png`, width: BAND_WIDTH, height, alt });
    }
  } finally {
    await browser.close();
  }
  // The wordmark at 152 x 34.5 (the header), 2x; the two dots at 26 wide (the ticket's), 3x.
  const wordmark = await mark("sheltuh-wordmark.svg", 304, 69);
  writeFileSync(path.join(headlines, "wordmark.png"), wordmark);
  writeFileSync(path.join(headlines, "dots.png"), await mark("sheltuh-dots.svg", 78, 25));
  const key = (n: string) => n.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  const source = `// Generated by scripts/render-email-display.ts. Don't edit by hand.

/** One Bootzy line as a hosted 2x PNG (public/email/headline, or display for the bands): its path, shown size and alt text (plain words). */
export interface EmailDisplay {
  path: string;
  width: number;
  height: number;
  alt: string;
}

/** The emails' Bootzy headlines and bands (brand supplement §1.2: never live text). */
export const EMAIL_DISPLAY = {
${out.map((o) => `  ${key(o.name)}: { path: "${o.path}", width: ${o.width}, height: ${o.height}, alt: ${JSON.stringify(o.alt)} },`).join("\n")}
} as const satisfies Record<string, EmailDisplay>;

export type EmailDisplayName = keyof typeof EMAIL_DISPLAY;

/** The two-dot mark, black on white, 78 x 25: shown 22 wide beside an email's label and 26 on a ticket. */
export const EMAIL_DOTS_PATH = "/email/headline/dots.png";

/** The uppercase wordmark, black on white, 304 x 69 (shown 152 wide in the header, 104 in the footer), sent inline. The same bytes as public/email/headline/wordmark.png. */
export const EMAIL_WORDMARK_BLACK_PNG_BASE64 =
  "${wordmark.toString("base64")}";
`;
  writeFileSync(path.join(root, "lib/server/email-display.ts"), source);
  console.log(`Wrote ${out.length} PNGs.`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

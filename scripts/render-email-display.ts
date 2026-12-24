/**
 * Renders the emails' Bootzy lines as PNGs (the owner's "Front page" email
 * direction, with two pieces of "Pass it on"; mockups in the owner's notes,
 * email-options/d1-front-page-*.png and d3-pass-it-on-*.png). Bootzy is never
 * live text in an email (brand supplement §1.2): the licensed face isn't
 * embedded, and most clients wouldn't load it, so each line ships as a 2x
 * PNG with plain-words alt text.
 *
 *   node --import tsx scripts/render-email-display.ts
 *
 * Writes:
 *   public/email/display/<name>.png   each headline (black on white) and band (black on orange), 2x
 *   lib/server/email-display.ts       their paths, shown sizes and alt text, and the black
 *                                     wordmark (public/brand/sheltuh-wordmark.svg) as an inline PNG
 *
 * Headlines: Bootzy 52/50 (the mockups' `h-xl`), at most 520 wide (the
 * column inside 40px sides); a phone scales the image to its 335px column.
 * Bands: the phrase repeated on three rows, offset, cropped to 600 wide
 * (d3's `band()`); the ticket stub's "ADMIT ONE" strip is one row at 40/38.
 * Rerun when a line changes. Uses Playwright's Chromium (a dev dependency);
 * nothing is fetched: the font is app/fonts/bootzy/Bootzy-Regular.woff2. The
 * letter spacing is the site's --display-tracking (app/globals.css).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const root = process.cwd();
const PINNED_CHROMIUM = "/opt/pw-browsers/chromium";
const SCALE = 2;
const font = readFileSync(path.join(root, "app/fonts/bootzy/Bootzy-Regular.woff2")).toString("base64");
/** Every Bootzy line's letter spacing, from its one source. */
const tracking = /--display-tracking:\s*([^;]+);/.exec(readFileSync(path.join(root, "app/globals.css"), "utf8"))?.[1];
if (!tracking) throw new Error("app/globals.css has no --display-tracking.");

/** Headlines: the name, the lines as drawn (capitals; `|` breaks a line), and the alt text in plain words. */
const HEADLINES: ReadonlyArray<[string, string, string]> = [
  ["youre-in", "YOU’RE IN.", "You’re in."],
  ["confirm-tickets", "CONFIRM YOUR|FREE TICKETS.", "Confirm your free tickets."],
  ["confirm-spot", "CONFIRM|YOUR SPOT.", "Confirm your spot."],
  ["tickets-back", "TICKETS|ARE BACK.", "Tickets are back."],
  ["new-events", "NEW EVENTS.", "New events."],
  ["see-you-there", "SEE YOU THERE.", "See you there."],
  ["youre-invited", "YOU’RE INVITED.", "You’re invited."],
  ["find-your-place", "FIND YOUR PLACE.|FIND YOUR PEOPLE.", "Find your place. Find your people."],
  ["ticket-for-you", "A TICKET|FOR YOU.", "A ticket for you."],
  ["ticket-sent", "TICKET SENT.", "Ticket sent."],
  ["ticket-back", "YOUR TICKET|IS BACK.", "Your ticket is back."],
  ["confirm-email", "CONFIRM|YOUR EMAIL.", "Confirm your email."],
  ["reset-password", "RESET YOUR|PASSWORD.", "Reset your password."],
  ["password-changed", "PASSWORD|CHANGED.", "Password changed."],
  ["thanks-for-applying", "THANKS FOR|APPLYING.", "Thanks for applying."],
  ["you-make-the-space", "YOU MAKE|THE SPACE.", "You make the space."],
  ["few-things", "A FEW THINGS|TO KNOW.", "A few things to know."],
  ["more-than-tickets", "MORE THAN|TICKETS.", "More than tickets."],
  ["thats-a-wrap", "THAT’S A WRAP.", "That’s a wrap."],
  ["great-to-meet-you", "GREAT TO|MEET YOU.", "Great to meet you."],
  ["not-reserved", "TICKETS|NOT RESERVED.", "Tickets not reserved."],
];

/** Bands: the name, the phrase, its alt text, the size (d3: 56 for an announcement, 60 for the welcome). */
const BANDS: ReadonlyArray<[string, string, string, number]> = [
  ["band-tell-a-friend", "TELL A FRIEND", "Tell a friend.", 56],
  ["band-come-as-u-are", "COME AS Ü ARE", "Come as you are.", 60],
];

const HEADLINE_MAX = 520;
const BAND_WIDTH = 600;

function shell(body: string): string {
  return `<!DOCTYPE html><html><head><style>@font-face{font-family:B;src:url(data:font/woff2;base64,${font}) format('woff2')}
html,body{margin:0;padding:0}#x{display:inline-block;font-family:B;font-weight:400;letter-spacing:${tracking};font-synthesis:none}</style></head><body>${body}</body></html>`;
}

interface Out {
  name: string;
  width: number;
  height: number;
  alt: string;
}

async function main() {
  const dir = path.join(root, "public/email/display");
  mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch(existsSync(PINNED_CHROMIUM) ? { executablePath: PINNED_CHROMIUM } : {});
  const out: Out[] = [];
  let wordmark: Buffer = Buffer.alloc(0);
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 600 }, deviceScaleFactor: SCALE });
    for (const [name, text, alt] of HEADLINES) {
      const lines = text.split("|").map((l) => l.replace(/&/g, "&amp;")).join("<br>");
      await page.setContent(shell(`<div id="x" style="background:#fff;color:#000;font-size:52px;line-height:50px;padding:2px 0 0 0;white-space:nowrap">${lines}</div>`));
      await page.evaluate(() => document.fonts.ready);
      const box = (await page.locator("#x").boundingBox())!;
      const width = Math.ceil(box.width);
      const height = Math.ceil(box.height);
      if (width > HEADLINE_MAX) throw new Error(`${name} is ${width}px wide, over ${HEADLINE_MAX}`);
      await page.screenshot({ path: path.join(dir, `${name}.png`), clip: { x: 0, y: 0, width, height } });
      out.push({ name, width, height, alt });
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
      await page.screenshot({ path: path.join(dir, `${name}.png`), clip: { x: 0, y: 0, width: BAND_WIDTH, height } });
      out.push({ name, width: BAND_WIDTH, height, alt });
    }
    // The ticket stub's strip (d3's ticket): one row, 40/38, on orange; the stub crops it to its own width.
    await page.setContent(
      shell(`<div id="x" style="display:block;width:${BAND_WIDTH}px;overflow:hidden;background:#ff4800;color:#000;padding:12px 0 8px"><div style="white-space:nowrap;margin-left:-2px;font-size:40px;line-height:38px">${"ADMIT ONE ".repeat(8)}</div></div>`),
    );
    await page.evaluate(() => document.fonts.ready);
    const admit = (await page.locator("#x").boundingBox())!;
    await page.screenshot({ path: path.join(dir, "admit-one.png"), clip: { x: 0, y: 0, width: BAND_WIDTH, height: Math.ceil(admit.height) } });
    out.push({ name: "admit-one", width: BAND_WIDTH, height: Math.ceil(admit.height), alt: "Admit one" });
    // The black wordmark (the Front page header and footer), 106 x 24 at 2x, transparent: sent inline (cid).
    const svg = readFileSync(path.join(root, "public/brand/sheltuh-wordmark.svg"), "utf8").replace("<svg ", '<svg width="106" height="24" ');
    await page.setViewportSize({ width: 106, height: 24 });
    await page.setContent(`<!DOCTYPE html><html><head><style>html,body{margin:0;padding:0;background:transparent}svg{display:block;color:#000}</style></head><body>${svg}</body></html>`);
    wordmark = await page.screenshot({ clip: { x: 0, y: 0, width: 106, height: 24 }, omitBackground: true });
    // The same PNG hosted, for the Supabase auth templates (they can't attach an inline image).
    writeFileSync(path.join(dir, "wordmark-black.png"), wordmark);
  } finally {
    await browser.close();
  }
  const key = (n: string) => n.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  const source = `// Generated by scripts/render-email-display.ts. Don't edit by hand.

/** One Bootzy line as a hosted 2x PNG (public/email/display): its path, shown size and alt text (plain words). */
export interface EmailDisplay {
  path: string;
  width: number;
  height: number;
  alt: string;
}

/** The emails' Bootzy headlines, bands and the ticket stub's strip (brand supplement §1.2: never live text). */
export const EMAIL_DISPLAY = {
${out.map((o) => `  ${key(o.name)}: { path: "/email/display/${o.name}.png", width: ${o.width}, height: ${o.height}, alt: ${JSON.stringify(o.alt)} },`).join("\n")}
} as const satisfies Record<string, EmailDisplay>;

export type EmailDisplayName = keyof typeof EMAIL_DISPLAY;

/** The uppercase wordmark in black on transparent, 212 x 48 (shown at 106 x 24, and 88 x 20 in the footer), sent inline. */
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

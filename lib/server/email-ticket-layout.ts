import type { InlineImage } from "./email";
import { EMAIL_WORDMARK_BLACK_PNG_BASE64 } from "./email-display";
import { WORDMARK_CID } from "./email-layout";
import { walletBadgeHeight } from "@/lib/wallet-badges";

/**
 * What the shared email layout (lib/server/email-kit.ts) and the ticket email's own ticket
 * (lib/server/ticket-email.ts ticketCard) both use, to the owner's Dec 2026 designs (docs/design/ticket-email.md):
 * the colours, the two self-hosted faces, the hosted assets, the wallet badges and the wordmark.
 *
 * Instrument Sans and IBM Plex Mono come from the site's own https origin (never a third-party font host), with
 * Helvetica / Arial and Menlo / Consolas / Courier New where a client ignores web fonts (Gmail, Outlook). Light only.
 *
 * Bulletproof markup: `role="presentation"` tables, `bgcolor` beside every background, inline styles on every cell,
 * and one `@media (max-width:620px)` block for the phone. A client that ignores it still gets a layout that fits,
 * because every width is `width:100%; max-width:…`. Outlook for Windows gets a fixed 600px wrapper and
 * `mso-padding-alt` on the buttons; it squares the corners and drops the button's glow.
 */

export const TICKET_EMAIL_COLOURS = {
  /** The page, the column, the ticket and the orange button's label. */
  white: "#ffffff",
  /** Text, the ticket's edge and perforation, the outlined button. */
  ink: "#000000",
  /** Signal Orange: the primary button's fill only, never text. */
  signal: "#ff4800",
  /** Secondary text and labels (7.7:1 on white). */
  muted: "#55524a",
  /** Hairline dividers. */
  line: "#e4e4e4",
} as const;

export const SANS = `'Instrument Sans',Helvetica,Arial,sans-serif`;
export const MONO = `'IBM Plex Mono',Menlo,Consolas,'Courier New',monospace`;

/** The self-hosted faces (public/fonts/…, OFL; the same files the site's next/font serves). */
export const TICKET_EMAIL_FONTS = {
  sans: "/fonts/instrument-sans/InstrumentSans-latin-wght.woff2",
  mono400: "/fonts/ibm-plex-mono/IBMPlexMono-400-latin.woff2",
  mono500: "/fonts/ibm-plex-mono/IBMPlexMono-500-latin.woff2",
  mono600: "/fonts/ibm-plex-mono/IBMPlexMono-600-latin.woff2",
} as const;

/** The decorative PNGs, hosted on the site's origin (scripts/render-ticket-email-assets.ts draws them at 2x). */
export const TICKET_EMAIL_ASSETS = {
  // The old orange-framed card's stripes and notches: no longer in new emails, but kept (and still served) for the
  // emails already sent, which load them from the site.
  stripesDesktop: "/email/ticket/stripes-112.png",
  stripesPhone: "/email/ticket/stripes-72.png",
  notchLeft: "/email/ticket/notch-left.png",
  notchRight: "/email/ticket/notch-right.png",
  // The info rows' icons on a transparent ground: what emails sent before Dec 2026 load (kept, never overwritten).
  calendar: "/email/ticket/calendar.png",
  pin: "/email/ticket/pin.png",
  info: "/email/ticket/info.png",
  // The info rows' icons on their own grey tile (40 x 40, radius 10), the tile part of the image: a client's dark
  // mode never recolours an image, so the black icon stays on its light tile (Figma's dark-mode rule 6).
  calendarTile: "/email/ticket/calendar-tile.png",
  pinTile: "/email/ticket/pin-tile.png",
  infoTile: "/email/ticket/info-tile.png",
  /** An earlier offer placeholder (scripts/render-ticket-qr-locked.ts), kept for emails already sent. */
  qrLocked: "/email/ticket/qr-locked.png",
  /** The ticket offer's placeholder: the faded pattern with a lock tile, 160 x 160. */
  qrLockedLock: "/email/ticket/qr-locked-lock.png",
} as const;

/** The badges' shown height (Figma "Email / Wallet buttons", 769:12112: both 48 tall, at their own proportions). */
const WALLET_BADGE_EMAIL_HEIGHT = 48;

/** A badge's width at WALLET_BADGE_EMAIL_HEIGHT, from its artwork's proportions (walletBadgeHeight at a wide reference). */
function walletBadgeWidthAt48(provider: "apple" | "google"): number {
  const reference = 10000;
  return Math.round((reference * WALLET_BADGE_EMAIL_HEIGHT) / walletBadgeHeight(provider, reference));
}

/**
 * No longer shown (the owner's Dec 2026 ticket has its own buttons); kept, with the files, for emails already sent.
 * The vendors' official wallet badges as PNGs (email clients can't be relied
 * on for SVG), rasterised unmodified from the committed SVGs
 * (lib/wallet-badges.ts) by scripts/render-ticket-email-assets.ts at 2x and
 * 3x, transparent outside the badge. Both are 48 tall, each at its own
 * proportions (Figma 769:12112): Apple's 152 x 48 (110.739 x 35.016 scaled),
 * Google's 174 x 48 (199 x 55 scaled). The same on a phone: 152 + 12 + 174
 * fits the 342px column.
 */
export const TICKET_EMAIL_WALLET_BADGES = {
  apple: {
    x2: "/email/ticket/apple-wallet-badge@2x.png",
    x3: "/email/ticket/apple-wallet-badge@3x.png",
    width: walletBadgeWidthAt48("apple"),
    height: WALLET_BADGE_EMAIL_HEIGHT,
  },
  google: {
    x2: "/email/ticket/google-wallet-badge@2x.png",
    x3: "/email/ticket/google-wallet-badge@3x.png",
    width: walletBadgeWidthAt48("google"),
    height: WALLET_BADGE_EMAIL_HEIGHT,
  },
} as const;

/** The site's https origin, or null (a local http dev server gets no web fonts). */
function httpsOrigin(siteUrl: string): string | null {
  try {
    const site = new URL(siteUrl);
    return site.protocol === "https:" ? site.origin : null;
  } catch {
    return null;
  }
}

/** A hosted asset's absolute URL: the site's origin plus its path. */
export function ticketAssetUrl(siteUrl: string, assetPath: string): string {
  return `${siteUrl.replace(/\/+$/, "")}${assetPath}`;
}

/** `@font-face` for the self-hosted faces on an https site, else nothing (the fallbacks alone). */
export function ticketFontFace(siteUrl: string): string {
  const origin = httpsOrigin(siteUrl);
  if (!origin) return "";
  const face = (family: string, weight: string, file: string) =>
    `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:swap;src:url('${origin}${file}') format('woff2')}\n`;
  return (
    face("Instrument Sans", "400 700", TICKET_EMAIL_FONTS.sans) +
    face("IBM Plex Mono", "400", TICKET_EMAIL_FONTS.mono400) +
    face("IBM Plex Mono", "500", TICKET_EMAIL_FONTS.mono500) +
    face("IBM Plex Mono", "600", TICKET_EMAIL_FONTS.mono600)
  );
}

/** The wordmark, inline (`cid:`), at `width` x `height` (152 x 34 in the header, 104 x 24 in the footer). */
export function wordmarkTag(width: number, height: number): string {
  return `<img src="cid:${WORDMARK_CID}" width="${width}" height="${height}" alt="Sheltüh" style="display:block;border:0;width:${width}px;height:auto;font-family:${SANS};font-size:20px;line-height:24px;font-weight:700;color:${TICKET_EMAIL_COLOURS.ink}">`;
}

/** The wordmark's inline attachment: black on its own white ground. Its name is the brand's, never anything about the order. */
export function ticketWordmarkImage(): InlineImage {
  return {
    cid: WORDMARK_CID,
    contentType: "image/png",
    content: Buffer.from(EMAIL_WORDMARK_BLACK_PNG_BASE64, "base64"),
    filename: "sheltuh.png",
  };
}

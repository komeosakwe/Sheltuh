import type { InlineImage } from "./email";
import { EMAIL_WORDMARK_BLACK_PNG_BASE64 } from "./email-display";
import { WORDMARK_CID } from "./email-layout";
import { walletBadgeHeight } from "@/lib/wallet-badges";

/**
 * The ticket email's own look (docs/design/ticket-email.md; the poster ticket
 * from Figma "Ticket email v3", the site's FullTicket): white, black type,
 * cream ticket paper, Signal Orange for the ticket's tabs, its big title and
 * the primary button's fill, and a darker orange (#D03E00, 4.8:1 on white,
 * 4.6:1 on cream) for the small orange texts (owner decision P1). Instrument Sans and IBM
 * Plex Mono, self-hosted on the site's own https origin (never a third-party
 * font host), with Arial / Courier New where a client ignores web fonts
 * (Gmail, Outlook). Light only.
 *
 * Bulletproof markup: `role="presentation"` tables, `bgcolor` beside every
 * background, inline styles on every cell (the desktop values), and a
 * `@media (max-width:620px)` block of short classes for the phone values; a
 * client that ignores the media query (the Gmail app with a non-Google
 * account) shows the fluid desktop layout, which scales down because every
 * width is `width:100%; max-width:…`. Outlook for Windows gets a fixed 600px
 * wrapper and `mso-padding-alt` on the buttons; it drops the radii, which is
 * acceptable.
 *
 * Its colours, fonts, assets, phone rules and wordmark are shared by the
 * one layout every email uses (lib/server/email-kit.ts) and the ticket
 * email's poster ticket (lib/server/ticket-email.ts ticketCard).
 */

export const TICKET_EMAIL_COLOURS = {
  /** The page, the column and the ticket's inside. */
  white: "#ffffff",
  /** Text, the perforation, the outline button and chips' strokes (21:1 on white). */
  ink: "#000000",
  /** Signal Orange: the ticket's tabs and big title, the primary button (black text on it, 6.18:1). Never small text. */
  signal: "#ff4800",
  /** The ticket's small orange texts ("Backup code", the tagline): 4.8:1 on white, 4.6:1 on cream (owner decision P1). */
  signalText: "#d03e00",
  /** Secondary text: grey-600, the Front page's muted (6.7:1 on white, 6.5:1 on cream). */
  muted: "#5c5a55",
  /** Hairline dividers. */
  line: "#e5e3de",
  /** The info rows' icon circles. */
  surface: "#f2f1ee",
  /** The ticket's paper and the "Going with friends?" box. */
  cream: "#fffae7",
} as const;

export const SANS = `'Instrument Sans',Arial,Helvetica,sans-serif`;
export const MONO = `'IBM Plex Mono','Courier New',monospace`;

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
  /** A ticket offer's QR placeholder (scripts/render-ticket-qr-locked.ts): a faded pattern that doesn't decode. */
  qrLocked: "/email/ticket/qr-locked.png",
  /** The 1201 ticket's placeholder (Figma 769:12323): the pattern on the ticket's cream with a lock tile, 160 x 160. */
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
 * The vendors' official wallet badges as PNGs (email clients can't be relied
 * on for SVG), rasterised unmodified from the committed SVGs
 * (lib/wallet-badges.ts) by scripts/render-ticket-email-assets.ts at 2x and
 * 3x, transparent outside the badge. Both are 48 tall, each at its own
 * proportions (Figma 769:12112): Apple's 152 x 48 (110.739 x 35.016 scaled),
 * Google's 174 x 48 (199 x 55 scaled). The same on a phone: 152 + 16 + 174
 * fits the 343px column.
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

/**
 * The phone values (≤620px), as classes on the elements whose inline style
 * holds the desktop value (the poster ticket's too, so the shared layout,
 * lib/server/email-kit.ts, adds them wherever the ticket appears; its title's
 * phone size is ticketPhoneRules', lib/server/ticket-email.ts). `.ei` caps
 * the event photo's box on a phone (a portrait upload is cropped, not run
 * tall). Kept short: Gmail clips a message over 102KB.
 */
export const TICKET_PHONE_RULES = `.tx{padding-left:16px!important;padding-right:16px!important}
.tf{display:block!important;width:100%!important;padding:0 0 14px 0!important}
.ei{max-height:360px!important}
.pf{padding-left:6px!important;padding-right:6px!important}
.wb{max-width:100%!important;height:auto!important}`;

/** The wordmark, inline (`cid:`), at `width` x `height` (106 x 24 in the header, 88 x 20 in the footer). */
export function wordmarkTag(width: number, height: number): string {
  return `<img src="cid:${WORDMARK_CID}" width="${width}" height="${height}" alt="Sheltuh" style="display:block;border:0;width:${width}px;height:${height}px;font-family:${SANS};font-size:16px;line-height:20px;font-weight:700;color:${TICKET_EMAIL_COLOURS.ink}">`;
}

/** The wordmark's inline attachment: black on transparent (the Front page header and footer). Its name is the brand's, never anything about the order. */
export function ticketWordmarkImage(): InlineImage {
  return {
    cid: WORDMARK_CID,
    contentType: "image/png",
    content: Buffer.from(EMAIL_WORDMARK_BLACK_PNG_BASE64, "base64"),
    filename: "sheltuh.png",
  };
}

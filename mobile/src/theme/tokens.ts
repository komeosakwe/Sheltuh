/**
 * The app's design tokens, ported from the web's app/globals.css (docs/design-system.md, "The system in one
 * screen"; docs/design/check-in.md §2). __tests__/tokens.test.ts reads ../app/globals.css and fails if any
 * value here drifts from it: change the web first, then here.
 *
 * Black and white structure; Signal Orange only for a screen's one primary action and the brand's dots, always
 * with black text; radius 8 for things you tap and 16 for things you look at; 1.5px control strokes; no
 * shadows; an 8pt grid; 48pt targets.
 */

/** A colour scheme's semantic colours (the web's custom properties of the same names). */
export interface Palette {
  background: string;
  card: string;
  surface: string;
  surfaceBorder: string;
  foreground: string;
  muted: string;
  /** The pressed fill of cards, rows and unselected chips only (the web's hover fill). */
  hover: string;
  disabled: string;
  accent: string;
  accentForeground: string;
  danger: string;
  dangerForeground: string;
}

/** Each palette key's custom property in app/globals.css. */
export const PALETTE_CSS_VARS: Record<keyof Palette, string> = {
  background: "--background",
  card: "--card",
  surface: "--surface",
  surfaceBorder: "--surface-border",
  foreground: "--foreground",
  muted: "--muted",
  hover: "--hover",
  disabled: "--disabled",
  accent: "--accent",
  accentForeground: "--accent-foreground",
  danger: "--danger",
  dangerForeground: "--danger-foreground",
};

/** Light (`:root`). */
export const light: Palette = {
  background: "#ffffff",
  card: "#ffffff",
  surface: "#f2f1ee",
  surfaceBorder: "#e5e3de",
  foreground: "#000000",
  muted: "#5c5c5c",
  hover: "#fffae7",
  disabled: "#a3a3a3",
  accent: "#000000",
  accentForeground: "#ffffff",
  danger: "#b3261e",
  dangerForeground: "#ffffff",
};

/** Dark (`[data-theme="dark"]`). */
export const dark: Palette = {
  background: "#000000",
  card: "#141414",
  surface: "#1f1f1f",
  surfaceBorder: "#333333",
  foreground: "#ffffff",
  muted: "#a3a3a3",
  hover: "#1a1a1a",
  disabled: "#5c5c5c",
  accent: "#ffffff",
  accentForeground: "#000000",
  danger: "#ff6b5e",
  dangerForeground: "#000000",
};

/**
 * The door's ink surface for dark venues (`[data-door]`), whatever the phone's theme. `disabled` and `hover` aren't
 * re-scoped on the web's door, so they keep Dark's values.
 */
export const door: Palette = {
  background: "#0b0b0b",
  card: "#0b0b0b",
  surface: "#1a1a1a",
  surfaceBorder: "#3a3833",
  foreground: "#f3f0e8",
  muted: "#a39e93",
  hover: "#1a1a1a",
  disabled: "#5c5c5c",
  accent: "#f3f0e8",
  accentForeground: "#0b0b0b",
  danger: "#ff6b5e",
  dangerForeground: "#0b0b0b",
};

/** Constants that never change with the theme (`:root`). */
export const brand = {
  /** Signal Orange: the one primary action and the dots. Never small orange text, borders or focus rings. */
  signal: "#ff4800",
  /** The only text colour on orange (6.18:1). */
  signalForeground: "#000000",
  ink: "#000000",
  paper: "#ffffff",
} as const;

export const BRAND_CSS_VARS: Record<keyof typeof brand, string> = {
  signal: "--signal",
  signalForeground: "--signal-foreground",
  ink: "--ink",
  paper: "--paper",
};

/** The door's three answers, each fill with its text pair. Never decoration, and never the only signal. */
export const doorTones = {
  admit: "#3ddc84",
  admitForeground: "#0b0b0b",
  refuse: "#b3261e",
  refuseForeground: "#f3f0e8",
  hold: "#ffb020",
  holdForeground: "#0b0b0b",
} as const;

export const DOOR_TONE_CSS_VARS: Record<keyof typeof doorTones, string> = {
  admit: "--door-admit",
  admitForeground: "--door-admit-foreground",
  refuse: "--door-refuse",
  refuseForeground: "--door-refuse-foreground",
  hold: "--door-hold",
  holdForeground: "--door-hold-foreground",
};

/**
 * The category tags' Dark pairs (the web's `[data-tag]` blocks, `--tag-tint-dark` behind `--tag-ink-dark`): the fan
 * screens are always dark. `neutral` is also Free, Sold out, Ended and Reserved seating.
 */
export const tag = {
  liveMusic: { tint: "#2a2340", ink: "#c9b8ff" },
  art: { tint: "#1b2a3a", ink: "#a8cdf2" },
  workshop: { tint: "#3a2a1a", ink: "#f3c48e" },
  popUp: { tint: "#1b3022", ink: "#a3d9ae" },
  theatre: { tint: "#3a1e25", ink: "#f0afbf" },
  fashion: { tint: "#3a3014", ink: "#f0d27a" },
  neutral: { tint: "#171715", ink: "#d6d3cc" },
} as const;

export type TagTone = keyof typeof tag;

/** Each tag tone's `[data-tag="…"]` selector in app/globals.css. */
export const TAG_CSS_SELECTORS: Record<TagTone, string> = {
  liveMusic: '[data-tag="live-music"]',
  art: '[data-tag="art"]',
  workshop: '[data-tag="workshop"]',
  popUp: '[data-tag="pop-up"]',
  theatre: '[data-tag="theatre"]',
  fashion: '[data-tag="fashion"]',
  neutral: '[data-tag="neutral"]',
};

/** Two radii, in points: 8 for things you tap and tags, 16 for things you look at (`--radius-*`). */
export const radius = { control: 8, card: 16 } as const;

export const RADIUS_CSS_VARS: Record<keyof typeof radius, string> = {
  control: "--radius-control",
  card: "--radius-card",
};

/** The 1.5pt stroke of inputs and secondary buttons (`--stroke-control`). */
export const strokeControl = 1.5;

/** The 8pt grid: space(1) = 8, space(0.5) = 4. */
export function space(steps: number): number {
  return steps * 8;
}

/** The least height and width of anything tappable. */
export const TARGET_MIN = 48;

/** Instrument Sans, one family name per weight (the TTFs in assets/fonts, from app/fonts/og). No Bootzy. */
export const fonts = {
  regular: "InstrumentSans-Regular",
  medium: "InstrumentSans-Medium",
  semibold: "InstrumentSans-SemiBold",
  bold: "InstrumentSans-Bold",
} as const;

/**
 * The type styles the app uses, from the web's (docs/design-system.md, "Type"), in points. Every one scales with
 * the phone's text size: layouts use minimum heights, never fixed ones.
 */
export const type = {
  /** heading-h1 on phones. */
  title: { fontFamily: fonts.bold, fontSize: 28, lineHeight: 34 },
  /** heading-h3. */
  heading: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 26 },
  /** heading-h4. */
  subheading: { fontFamily: fonts.semibold, fontSize: 18, lineHeight: 24 },
  bodyL: { fontFamily: fonts.regular, fontSize: 18, lineHeight: 26 },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24 },
  bodyS: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  /** Field labels: body-s Medium. */
  label: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 },
  /** label-button. */
  button: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 20 },
  /** Counter numerals. */
  numeral: { fontFamily: fonts.bold, fontSize: 40, lineHeight: 44 },
  /** heading-h1's tracking (-0.015em): the event's title and a host's name. Instrument Sans, never Bootzy. */
  display: { fontFamily: fonts.bold, fontSize: 32, lineHeight: 40, letterSpacing: -0.5 },
  /** A list row's title: an event row, a ticket, a venue. */
  itemTitle: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22 },
  /** The web's mono-m: Instrument Sans with tabular figures, for dates, times, places, prices and counts. */
  metaM: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, fontVariant: ["tabular-nums"] },
  /** The web's mono-s. */
  metaS: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16, fontVariant: ["tabular-nums"] },
  /** A category tag's label. */
  tag: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16 },
} as const;

/**
 * The fan side's looks where docs/design/app-fan-b1.md §9 overrides the Figma (App v5) for the brand rules, which
 * the owner hasn't confirmed yet. Each override is one switch here: set it to the Figma's value and every screen
 * follows. The spec's values are the defaults.
 */
export interface FanLook {
  /**
   * A selected chip, day cell or filter button (§9 #1). `mark`: white fill, black label, the two orange dots.
   * `signal`: the Figma's orange fill with a black label, no dots.
   */
  selectedChip: "mark" | "signal";
  /** Chips' corners (§9 #8). `control`: radius 8. `pill`: the Figma's fully rounded chips. */
  chipShape: "control" | "pill";
  /**
   * The tab bar (§9 #6, #7). `bar`: full width, flush to the bottom, the selected tab white with the two dots.
   * `floating`: the Figma's floating pill bar, the selected tab an orange icon on a pill highlight.
   */
  tabBar: "bar" | "floating";
  /** Prices and dates on cards and rows (§9 #2, #3). `foreground`: white. `signal`: the Figma's orange text. */
  factTone: "foreground" | "signal";
  /** Bottom sheets (§9 #12). `dark`: the `card` fill, no grabber. `light`: the Figma's white sheet with a grabber. */
  sheet: "dark" | "light";
}

export const fanLook: FanLook = {
  selectedChip: "mark",
  chipShape: "control",
  tabBar: "bar",
  factTone: "foreground",
  sheet: "dark",
};

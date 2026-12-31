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
  muted: "#5c5a55",
  hover: "#fffae7",
  disabled: "#a3a09a",
  accent: "#000000",
  accentForeground: "#ffffff",
  danger: "#b0103a",
  dangerForeground: "#ffffff",
};

/** Dark (`[data-theme="dark"]`). */
export const dark: Palette = {
  background: "#000000",
  card: "#141413",
  surface: "#1f1e1c",
  surfaceBorder: "#353330",
  foreground: "#ffffff",
  muted: "#a3a09a",
  hover: "#1f1e1c",
  disabled: "#5c5a55",
  accent: "#ffffff",
  accentForeground: "#000000",
  danger: "#ff7a90",
  dangerForeground: "#000000",
};

/**
 * The door's ink surface for dark venues (`[data-door]`), whatever the phone's theme. The web's door pins its own
 * `hover` and `disabled` too, so the warm greys of Light and Dark (brand-supplement.md §2) never reach it.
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
  /**
   * Signal Orange: the one primary action and the dots. The brand rule is no small orange text, borders or focus
   * rings; the fan side's Figma looks (fanLook) relax it, with small orange text only where it reads at 4.5:1 (on
   * black and the dark card, never on white).
   */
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

/** Continue with Google's colours (Google's branding guidelines), one set per palette. */
export interface GoogleButtonColours {
  fill: string;
  /** The 1pt edge: what carries the boundary on black (WCAG 1.4.11). */
  stroke: string;
  /** The title, and the pressed wash (12% of it over `fill`). */
  text: string;
}

/**
 * Continue with Google (docs/design/app-fan-b1.md §5.10a): the web's `--google-fill`, `--google-stroke` and
 * `--google-text`, Light (`:root`, the light sheet) and Dark (`[data-theme="dark"]`, the fan screens).
 */
export const googleButton: { light: GoogleButtonColours; dark: GoogleButtonColours } = {
  light: { fill: "#ffffff", stroke: "#747775", text: "#1f1f1f" },
  dark: { fill: "#131314", stroke: "#8e918f", text: "#e3e3e3" },
};

export const GOOGLE_BUTTON_CSS_VARS: Record<keyof GoogleButtonColours, string> = {
  fill: "--google-fill",
  stroke: "--google-stroke",
  text: "--google-text",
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

/**
 * Motion (the owner's picks, 31 Dec 2026: sheltuh-notes motion/MOTION-DECISIONS.md, timings from its options board).
 * Durations in ms: `press` press feedback in, `quick` fades and state changes, `base` sheets and moves, `mark` the two
 * dots joining once, `moment` the longest one-off (a rise). Under Reduce Motion an animation takes `reduced` (a fade
 * only) or none. Transform and opacity only, on the native driver; nothing overshoots.
 */
export const motion = { press: 100, quick: 150, base: 200, mark: 400, moment: 600, reduced: 100 } as const;

/**
 * The curves, as cubic Béziers for `Easing.bezier`: `settle` for things arriving (they slow into place and stop),
 * `move` for things going between two places, `out` and `in` for plain fades (CSS's ease-out and ease-in).
 */
export const easing = {
  settle: [0.2, 0.7, 0.2, 1],
  move: [0.2, 0, 0, 1],
  out: [0, 0, 0.58, 1],
  in: [0.42, 0, 1, 1],
} as const satisfies Record<string, readonly [number, number, number, number]>;

/** How far each of the two dots travels to join, in a mark `width` wide: the web's 12.5 of the mark's 109.84 units. */
export function dotsJoinShift(width: number): number {
  return (width * 12.5) / 109.84;
}

/** Instrument Sans, one family name per weight (the TTFs in assets/fonts, from app/fonts/og). */
export const fonts = {
  regular: "InstrumentSans-Regular",
  medium: "InstrumentSans-Medium",
  semibold: "InstrumentSans-SemiBold",
  bold: "InstrumentSans-Bold",
} as const;

/**
 * Bootzy TM, the brand's display face (the owner's licence; assets/fonts/BOOTZY.md): Regular only, so a style in it
 * never sets a weight (nothing synthesised). It lacks "·", "…", "→", "×" and macrons, so AppText sets those in
 * Instrument Sans (ui/display-runs.ts).
 */
export const displayFont = "Bootzy-Regular";

/** IBM Plex Mono (OFL), the brand's face for functional details: dates, places, prices and counts. */
export const monoFonts = {
  regular: "IBMPlexMono-Regular",
  medium: "IBMPlexMono-Medium",
} as const;

/**
 * Latte's final app Figma (App v8): its colour variables that aren't palette colours. `glass` fills the search bar
 * and chips over the map and feed; `nav` and `navStroke` the floating tab bar; `selected` a selected tab's square and
 * an icon button's fill; `cream` the ticket's paper and a second avatar fill.
 */
export const figma = {
  glass: "rgba(31,31,31,0.72)",
  glassStroke: "rgba(255,255,255,0.16)",
  nav: "rgba(41,41,41,0.55)",
  navStroke: "rgba(255,255,255,0.18)",
  selected: "rgba(255,255,255,0.16)",
  cream: "#fffae7",
  /** A raised surface: bottom sheets, cards on black (`surface/raised`). */
  raised: "#303030",
  /** A sheet's drag handle on `raised` (`surface/inverse`). */
  handle: "#1c1b17",
  /** A 1pt line on black or `raised` (`border/subtle`), and a row's mono badge. */
  line: "#333333",
  /** A logo's square on `raised` while there's no logo (S1). */
  placeholder: "#3a3a3a",
  /** The heart at a tile's foot (S1, U1). */
  heart: "#a3a3a3",
  /** An event's About on black (E1). */
  soft: "#c9c9c9",
  /** Behind a sheet or dialog (`overlay/dim`). */
  dim: "rgba(0,0,0,0.72)",
  /** The tab bar's width at 390 (358) sits 16 from each edge; its radius. */
  barRadius: 16,
} as const;

/** Dark's colours with the raised grey behind them: App v8's pages on `surface/raised` (H9, H11, HO2). */
export const raisedPage: Palette = { ...dark, background: figma.raised, surfaceBorder: figma.line };

/**
 * Bootzy's letter spacing, for every size, as a share of it: +2% (owner, 23 Dec 2026, over App v8's -6%). The website
 * uses the same. The logo is artwork, not type.
 */
export const DISPLAY_TRACKING = 0.02;

/** A Bootzy style: the only way to make one, so all share the tracking (`__tests__/bootzy.test.tsx`). */
const bootzy = (fontSize: number, lineHeight: number) => ({ fontFamily: displayFont, fontSize, lineHeight, letterSpacing: fontSize * DISPLAY_TRACKING });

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
  /** heading-h1's tracking (-0.015em): a host's name. */
  display: { fontFamily: fonts.bold, fontSize: 32, lineHeight: 40, letterSpacing: -0.5 },
  /** A list row's title: an event row, a ticket, a venue. */
  itemTitle: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22 },
  /** The web's mono-m: Instrument Sans with tabular figures, for dates, times, places, prices and counts. */
  metaM: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, fontVariant: ["tabular-nums"] },
  /** The web's mono-s. */
  metaS: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 16, fontVariant: ["tabular-nums"] },
  /** A category tag's label. */
  tag: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16 },
  // Latte's App v8 styles: line height 1.3 (1.2 for headings) and -0.75% tracking, as the Figma's text styles.
  /** Body/S. */
  fBodyS: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 18, letterSpacing: -0.1 },
  /** Body/S Strong. */
  fBodySStrong: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 18, letterSpacing: -0.1 },
  /** Body/M. */
  fBodyM: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 21, letterSpacing: -0.12 },
  /** Body/M Strong and Label/Button. */
  fBodyMStrong: { fontFamily: fonts.medium, fontSize: 16, lineHeight: 21, letterSpacing: -0.12 },
  /** Label/Tag: chips, tags and the tab labels. */
  fLabel: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16, letterSpacing: -0.09 },
  /** Mobile/H4. */
  fH4: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 22, letterSpacing: -0.14 },
  /** Mobile/H3. */
  fH3: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 24, letterSpacing: -0.15 },
  /** Mobile/H2: a screen's title ("Saved", "Your tickets"). */
  fH2: { fontFamily: fonts.bold, fontSize: 28, lineHeight: 34, letterSpacing: -0.21 },
  /**
   * Bootzy: an event's name on a feed card, set on its photo (the owner's pick of the editorial card, 21 Dec 2026, in
   * App v8's 342 × 184 photo): 30 on a 32 line (a tad under the 34 of 21 Dec, the owner's ask), so
   * two lines still clear the price tag. It replaces App v8's App/Display 20 and the 24 of 19 Dec.
   */
  fDisplayS: bootzy(30, 32),
  /** App/Display 32 · Bootzy (36pt in App v8): the biggest titles ("Saved"). 120% line height. */
  fDisplay: bootzy(36, 43),
  /** Bootzy: a screen's name in its header ("Privacy", "Report this event"): App v8's 38pt line. */
  fTitle: bootzy(32, 38),
  /** Bootzy: a heading on a page ("What’s wrong?") and the username over a profile: App v8's 29pt line. */
  fTitleM: bootzy(24, 29),
  /** An event page's title (G1): the display size on a 34 line. */
  fEventTitle: bootzy(36, 34),
  /** The event page's "About" (E1): the same size, set tight on a 21 line. */
  fTitleAbout: bootzy(24, 21),
  /** Bootzy: a section's heading in running text ("New faces for your room"): App v8's 21pt line. */
  fTitleS: bootzy(16, 21),
  /** The host's name in an event tile's foot (S1). */
  fBodyXS: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 13, letterSpacing: -0.08 },
  /** Mobile/H1: another member's name on their profile (U1). */
  fH1: { fontFamily: fonts.bold, fontSize: 36, lineHeight: 44, letterSpacing: -0.27 },
  /** Mono/S Medium · app: dates, places, prices and counts. */
  fMono: { fontFamily: monoFonts.medium, fontSize: 12, lineHeight: 16 },
  /** Mono/S Regular: section labels ("Recent searches"). */
  fMonoRegular: { fontFamily: monoFonts.regular, fontSize: 12, lineHeight: 16 },
} as const;

/**
 * The fan side's looks where docs/design/app-fan-b1.md §9 and designer Latte's Figma (App v5) differ. The owner
 * chose the Figma: each default below is the Figma's value, and the other value is the brand rule's alternative.
 * Each difference is one switch here, so the owner can flip any one back and every screen follows; a screen can also
 * take a whole other look (`FanLookProvider`, theme/fan-look.tsx). Not switches
 * (the brand or the law decides them): all-inclusive prices with no fee figure or stepper, the Instrument Sans
 * tabular "mono", no facet counts, and the features B1 leaves out.
 */
export interface FanLook {
  /**
   * A selected chip, day cell or filter button (§9 #1). `signal` (Figma): orange fill, black label, no dots.
   * `mark` (brand rule): white fill, black label, the two orange dots.
   */
  selectedChip: "mark" | "signal";
  /** Chips' corners (§9 #8). `pill` (Figma): fully rounded. `control` (brand rule): radius 8. */
  chipShape: "control" | "pill";
  /**
   * The tab bar (§9 #6, #7). `floating` (Figma): a floating pill bar, the selected tab an orange icon on a pill
   * highlight. `bar` (brand rule): full width, flush to the bottom, the selected tab white with the two dots.
   */
  tabBar: "bar" | "floating";
  /** Prices and dates on cards and rows (§9 #2, #3). `signal` (Figma): orange text. `foreground` (brand rule): white. */
  factTone: "foreground" | "signal";
  /** Bottom sheets (§9 #12). `light` (Figma): white, with a grabber. `dark` (brand rule): the `card` fill, no grabber. */
  sheet: "dark" | "light";
  /**
   * Secondary text actions ("Reset", "Clear") (§9 #4). `signal` (Figma): orange words, no underline, wherever orange
   * reads at 4.5:1 on what's behind them (black and the dark card; never white, where it's 3.4:1); `foreground` and
   * underlined there. `underline` (brand rule): always `foreground`, underlined.
   */
  textLink: "underline" | "signal";
  /** A focused text field's 2pt stroke (§9 #5). `signal` (Figma): orange. `foreground` (brand rule): white. */
  focusStroke: "foreground" | "signal";
  /**
   * Host logos (the host page's and "Hosted by") and small event thumbnails in suggestions (§9 #11). `round`
   * (Figma): circles. `control` (brand rule): radius 8. Event rows' photos stay radius 8 either way, as G3 and F5
   * draw them.
   */
  thumbShape: "control" | "round";
  /**
   * The host page's events and links (§9 #9). `tabs` (Figma, F5): Upcoming, Past and About (the links) as tabs, the
   * selected one white with an orange underline (a non-text mark, 6.18:1 on black). `stacked` (brand rule): the links,
   * then Upcoming and Past as sections one under the other, nothing hidden.
   */
  hostSections: "stacked" | "tabs";
  /**
   * A filter sheet's footer (§9 #13). `pair` (Figma): "Clear" (outline) and the orange main button side by side.
   * `single` (brand rule): one centred button, with Reset as a text action in the header.
   */
  sheetFooter: "single" | "pair";
  /**
   * The search field's resting stroke (§9 #19). `foreground` (brand rule, kept): the 1.5pt white stroke. `hairline`
   * (Figma): a 1pt `surfaceBorder` line, which is 1.7:1 on black and fails WCAG 1.4.11 (3:1), so not the default.
   */
  fieldStroke: "foreground" | "hairline";
}

/**
 * The app's default look: Latte's final Figma (App v8): radius-8 chips and rounded-square avatars, dark sheets with
 * one Done button, and the search bar's 1pt glass edge. Screens read the look
 * in scope through `useFanLook()` (theme/fan-look.tsx); this is its value wherever no `FanLookProvider` sets another.
 */
export const fanLook: FanLook = {
  selectedChip: "signal",
  chipShape: "control",
  tabBar: "floating",
  factTone: "signal",
  sheet: "dark",
  textLink: "signal",
  focusStroke: "signal",
  thumbShape: "control",
  hostSections: "tabs",
  sheetFooter: "single",
  fieldStroke: "foreground",
};

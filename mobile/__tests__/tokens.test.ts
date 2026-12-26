import { readFileSync } from "node:fs";
import path from "node:path";
import {
  brand,
  BRAND_CSS_VARS,
  dark,
  door,
  DOOR_TONE_CSS_VARS,
  doorTones,
  GOOGLE_BUTTON_CSS_VARS,
  googleButton,
  light,
  PALETTE_CSS_VARS,
  radius,
  RADIUS_CSS_VARS,
  strokeControl,
  tag,
  TAG_CSS_SELECTORS,
  type Palette,
  type TagTone,
  type as typeStyles,
  type GoogleButtonColours,
} from "~/theme/tokens";

/**
 * The app's tokens are the web's (app/globals.css): change the web first, then src/theme/tokens.ts. This reads
 * the web's CSS and fails when any value here has drifted from it.
 */
const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the first rule whose selector is exactly `selector` (wherever it's nested). */
function declarations(selector: string): Map<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|[\\s}])${escaped}\\s*\\{([^{}]*)\\}`).exec(css);
  if (!match?.[1]) throw new Error(`No ${selector} rule in app/globals.css`);
  const values = new Map<string, string>();
  for (const [, name, value] of match[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    if (name && value) values.set(name, value.trim().toLowerCase());
  }
  return values;
}

const root = declarations(":root");
const darkTheme = declarations('[data-theme="dark"]');
const doorScope = declarations("[data-door]");
const theme = declarations("@theme");

/** A scope's value for `name`, falling back to the scopes it inherits from (the door and Dark re-scope only some). */
function valueIn(scopes: readonly Map<string, string>[], name: string): string | undefined {
  for (const scope of scopes) {
    const value = scope.get(name);
    if (value !== undefined) return value;
  }
  return undefined;
}

function expectPalette(palette: Palette, scopes: Map<string, string>[]) {
  for (const [key, cssVar] of Object.entries(PALETTE_CSS_VARS) as [keyof Palette, string][]) {
    expect({ token: key, value: palette[key] }).toEqual({ token: key, value: valueIn(scopes, cssVar) });
  }
}

/** A Tailwind `@utility name { … }` block's plain declarations (font-size, line-height, …). */
function utility(name: string): Map<string, string> {
  const match = new RegExp(`@utility ${name}\\s*\\{([^{}]*)\\}`).exec(css);
  if (!match?.[1]) throw new Error(`No @utility ${name} in app/globals.css`);
  const values = new Map<string, string>();
  for (const [, prop, value] of match[1].matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) {
    if (prop && value) values.set(prop, value.trim().toLowerCase());
  }
  return values;
}

const rem = (value: string | undefined) => (value?.endsWith("rem") ? Number.parseFloat(value) * 16 : Number.NaN);

describe("the app's tokens match app/globals.css", () => {
  it("Light", () => expectPalette(light, [root]));
  it("Dark", () => expectPalette(dark, [darkTheme, root]));
  // The door re-scopes the whole palette (its own greys, pinned against the warm scale); Dark and Light are only fallbacks.
  it("the door's ink", () => expectPalette(door, [doorScope, darkTheme, root]));

  it("Signal Orange and the constants", () => {
    for (const [key, cssVar] of Object.entries(BRAND_CSS_VARS) as [keyof typeof brand, string][]) {
      expect({ token: key, value: brand[key] }).toEqual({ token: key, value: root.get(cssVar) });
    }
  });

  it("the door's three answers", () => {
    for (const [key, cssVar] of Object.entries(DOOR_TONE_CSS_VARS) as [keyof typeof doorTones, string][]) {
      expect({ token: key, value: doorTones[key] }).toEqual({ token: key, value: root.get(cssVar) });
    }
  });

  // Continue with Google: Light on the light sheet, Dark on the fan screens (§5.10a).
  it.each([
    ["light", [root]],
    ["dark", [darkTheme, root]],
  ] as const)("Continue with Google's %s colours", (scheme, scopes) => {
    for (const [key, cssVar] of Object.entries(GOOGLE_BUTTON_CSS_VARS) as [keyof GoogleButtonColours, string][]) {
      expect({ scheme, token: key, value: googleButton[scheme][key] }).toEqual({ scheme, token: key, value: valueIn(scopes, cssVar) });
    }
    // Dark sets its own three (not inherited from Light), so this can't pass by reading :root twice.
    if (scheme === "dark") expect(darkTheme.get("--google-fill")).toBe("#131314");
  });

  it("the two radii and the control stroke", () => {
    for (const [key, cssVar] of Object.entries(RADIUS_CSS_VARS) as [keyof typeof radius, string][]) {
      expect({ token: key, value: radius[key] }).toEqual({ token: key, value: rem(theme.get(cssVar)) });
    }
    expect(`${strokeControl}px`).toBe(root.get("--stroke-control"));
  });

  // The app is dark-first: a tag's tint and ink are the Dark pair.
  it("the category tags' Dark pairs", () => {
    for (const [tone, selector] of Object.entries(TAG_CSS_SELECTORS) as [TagTone, string][]) {
      const pair = declarations(selector);
      expect({ tone, ...tag[tone] }).toEqual({ tone, tint: pair.get("--tag-tint-dark"), ink: pair.get("--tag-ink-dark") });
    }
  });

  it("the meta styles are the web's mono-m and mono-s (Instrument Sans, tabular figures)", () => {
    for (const [style, name] of [
      ["metaM", "mono-m"],
      ["metaS", "mono-s"],
    ] as const) {
      const block = utility(name);
      expect({ style, fontSize: typeStyles[style].fontSize, lineHeight: typeStyles[style].lineHeight }).toEqual({
        style,
        fontSize: rem(block.get("font-size")),
        lineHeight: rem(block.get("line-height")),
      });
      expect(block.get("font-variant-numeric")).toBe("tabular-nums");
      expect(typeStyles[style].fontVariant).toEqual(["tabular-nums"]);
    }
  });

  it("finds the scopes it compares (so a renamed selector can't pass by matching nothing)", () => {
    expect(root.get("--signal")).toBe("#ff4800");
    expect(darkTheme.get("--background")).toBe("#000000");
    expect(doorScope.get("--background")).toBe("#0b0b0b");
  });
});

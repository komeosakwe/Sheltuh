import { readFileSync } from "node:fs";
import path from "node:path";
import {
  brand,
  BRAND_CSS_VARS,
  dark,
  door,
  DOOR_TONE_CSS_VARS,
  doorTones,
  light,
  PALETTE_CSS_VARS,
  radius,
  RADIUS_CSS_VARS,
  strokeControl,
  type Palette,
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
function valueIn(scopes: Map<string, string>[], name: string): string | undefined {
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

const rem = (value: string | undefined) => (value?.endsWith("rem") ? Number.parseFloat(value) * 16 : Number.NaN);

describe("the app's tokens match app/globals.css", () => {
  it("Light", () => expectPalette(light, [root]));
  it("Dark", () => expectPalette(dark, [darkTheme, root]));
  // The door re-scopes most of the palette; what it doesn't (`disabled`) comes from Dark, its ink base.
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

  it("the two radii and the control stroke", () => {
    for (const [key, cssVar] of Object.entries(RADIUS_CSS_VARS) as [keyof typeof radius, string][]) {
      expect({ token: key, value: radius[key] }).toEqual({ token: key, value: rem(theme.get(cssVar)) });
    }
    expect(`${strokeControl}px`).toBe(root.get("--stroke-control"));
  });

  it("finds the scopes it compares (so a renamed selector can't pass by matching nothing)", () => {
    expect(root.get("--signal")).toBe("#ff4800");
    expect(darkTheme.get("--background")).toBe("#000000");
    expect(doorScope.get("--background")).toBe("#0b0b0b");
  });
});

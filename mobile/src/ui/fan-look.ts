import { brand, figma, radius, strokeControl, type FanLook, type Palette } from "~/theme/tokens";

/*
 * The look switches' shared rules. Each takes the look in scope (`useFanLook()`, theme/fan-look.tsx), never the
 * app's default directly, so a screen under its own FanLookProvider (Search: `brandGuideLook`) gets its own.
 */

/** WCAG 2's relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG 2's contrast ratio between two `#rrggbb` colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (lighter + 0.05) / (darker + 0.05);
}

/** Small text's least contrast (WCAG 1.4.3, AA). */
const TEXT_CONTRAST_MIN = 4.5;

/**
 * A secondary text action's look ("Reset", "Clear"; FanLook.textLink) on `background`: the Figma's orange words
 * where orange reads at 4.5:1 there (black, the dark card), otherwise `foreground` and underlined (on the light
 * sheet orange is 3.4:1, too faint for small text).
 */
export function textActionLook(
  look: FanLook,
  palette: Palette,
  background: string = palette.background,
): { color: string; underline: boolean } {
  if (look.textLink === "signal" && contrastRatio(brand.signal, background) >= TEXT_CONTRAST_MIN) {
    return { color: brand.signal, underline: false };
  }
  return { color: palette.foreground, underline: true };
}

/** Chips' corners (FanLook.chipShape): the Figma's pill, or radius 8. */
export function chipRadius(look: FanLook): number {
  return look.chipShape === "pill" ? 999 : radius.control;
}

/** A host logo's or a small event thumbnail's corners at `size` points (FanLook.thumbShape): a circle, or radius 8. */
export function thumbRadius(look: FanLook, size: number): number {
  return look.thumbShape === "round" ? size / 2 : radius.control;
}

/**
 * The search field's stroke (FanLook.fieldStroke, FanLook.focusStroke): at rest the 1.5pt `foreground` stroke (or
 * the Figma's 1pt hairline); focused, 2pt in orange (the Figma) or `foreground`.
 */
export function fieldStroke(look: FanLook, palette: Palette, focused: boolean): { borderColor: string; borderWidth: number } {
  if (focused) return { borderColor: look.focusStroke === "signal" ? brand.signal : palette.foreground, borderWidth: 2 };
  return look.fieldStroke === "hairline"
    ? { borderColor: figma.glassStroke, borderWidth: 1 }
    : { borderColor: palette.foreground, borderWidth: strokeControl };
}

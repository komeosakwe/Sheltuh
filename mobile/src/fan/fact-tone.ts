import { brand, fanLook, type Palette } from "~/theme/tokens";

/** Prices and dates on cards and rows, and the event page's date: white, or the Figma's orange (tokens.ts fanLook.factTone). */
export function factColor(palette: Palette): string {
  return fanLook.factTone === "signal" ? brand.signal : palette.foreground;
}

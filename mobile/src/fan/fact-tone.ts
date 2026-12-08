import { brand, fanLook, type Palette } from "~/theme/tokens";

/**
 * Prices and dates on cards and rows, and the event page's date: the Figma's orange (6.18:1 on black, 5.1:1 on the
 * pressed fill) or white (tokens.ts fanLook.factTone). Only ever on the dark side: never on the light sheet.
 */
export function factColor(palette: Palette): string {
  return fanLook.factTone === "signal" ? brand.signal : palette.foreground;
}

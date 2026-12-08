import { brand, type FanLook, type Palette } from "~/theme/tokens";

/**
 * Prices and dates on cards and rows, and the event page's date, in the look in scope (`useFanLook()`): the
 * Figma's orange (6.18:1 on black, 5.1:1 on the pressed fill) or white (tokens.ts FanLook.factTone). Only ever on
 * the dark side: never on the light sheet.
 */
export function factColor(look: FanLook, palette: Palette): string {
  return look.factTone === "signal" ? brand.signal : palette.foreground;
}

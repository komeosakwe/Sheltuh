import { createContext, useContext, type ReactNode } from "react";
import { fanLook, type FanLook } from "./tokens";

const FanLookContext = createContext<FanLook>(fanLook);

/**
 * The fan look in scope (tokens.ts FanLook): the nearest `FanLookProvider`'s, else the app's default `fanLook`.
 * Every component that draws a look switch reads it here, so a screen can take another look without touching them.
 */
export function useFanLook(): FanLook {
  return useContext(FanLookContext);
}

/**
 * Gives everything inside `value` as its look, as PaletteScope does for colours: a screen wraps its content (Search:
 * `brandGuideLook`) and its chips, sheets, fields and rows follow, while the rest of the app keeps the default. It
 * reaches into RN `Modal` sheets opened inside it, as React context does.
 */
export function FanLookProvider({ value, children }: { value: FanLook; children: ReactNode }) {
  return <FanLookContext.Provider value={value}>{children}</FanLookContext.Provider>;
}

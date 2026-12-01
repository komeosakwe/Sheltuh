import { createContext, useContext, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { dark, light, type Palette } from "./tokens";

const PaletteContext = createContext<Palette | null>(null);

/** The phone's Light or Dark palette, unless a screen sets its own (the door's ink, below). */
export function usePalette(): Palette {
  const scoped = useContext(PaletteContext);
  const scheme = useColorScheme();
  return scoped ?? (scheme === "dark" ? dark : light);
}

/** Re-skins everything inside with `palette` (as the web's `[data-door]` scope). */
export function PaletteScope({ palette, children }: { palette: Palette; children: ReactNode }) {
  return <PaletteContext.Provider value={palette}>{children}</PaletteContext.Provider>;
}

import { displayFont, fonts, monoFonts } from "./tokens";

/** The font files for expo-font's useFonts, by the family names the type styles use. */
export const FONT_FILES = {
  [fonts.regular]: require("../../assets/fonts/InstrumentSans-Regular.ttf"),
  [fonts.medium]: require("../../assets/fonts/InstrumentSans-Medium.ttf"),
  [fonts.semibold]: require("../../assets/fonts/InstrumentSans-SemiBold.ttf"),
  [fonts.bold]: require("../../assets/fonts/InstrumentSans-Bold.ttf"),
  // Bootzy TM: the owner's licensed Bootzy (app/fonts/bootzy/Bootzy-Regular.woff2) as OTF; see assets/fonts/BOOTZY.md.
  [displayFont]: require("../../assets/fonts/Bootzy-Regular.otf"),
  // IBM Plex Mono: the web's public/fonts/ibm-plex-mono (Latin) as TTF, converted with fontTools, glyphs unchanged.
  [monoFonts.regular]: require("../../assets/fonts/IBMPlexMono-Regular.ttf"),
  [monoFonts.medium]: require("../../assets/fonts/IBMPlexMono-Medium.ttf"),
} as const;

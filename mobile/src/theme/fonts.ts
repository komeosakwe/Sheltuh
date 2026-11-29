import { fonts } from "./tokens";

/** The font files for expo-font's useFonts, by the family names the type styles use. */
export const FONT_FILES = {
  [fonts.regular]: require("../../assets/fonts/InstrumentSans-Regular.ttf"),
  [fonts.medium]: require("../../assets/fonts/InstrumentSans-Medium.ttf"),
  [fonts.semibold]: require("../../assets/fonts/InstrumentSans-SemiBold.ttf"),
  [fonts.bold]: require("../../assets/fonts/InstrumentSans-Bold.ttf"),
} as const;

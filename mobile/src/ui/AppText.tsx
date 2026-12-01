import { Text, type TextProps } from "react-native";
import { usePalette } from "~/theme/palette";
import { type } from "~/theme/tokens";

export type TextStyleName = keyof typeof type;

interface Props extends TextProps {
  variant?: TextStyleName;
  tone?: "foreground" | "muted" | "danger";
}

/** Text in a type style and a palette colour. It always scales with the phone's text size. */
export function AppText({ variant = "body", tone = "foreground", style, ...rest }: Props) {
  const palette = usePalette();
  return <Text {...rest} style={[type[variant], { color: palette[tone] }, style]} />;
}

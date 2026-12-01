import type { Ref } from "react";
import { Text, type TextInstance, type TextProps } from "react-native";
import { usePalette } from "~/theme/palette";
import { type } from "~/theme/tokens";

export type TextStyleName = keyof typeof type;

interface Props extends TextProps {
  variant?: TextStyleName;
  tone?: "foreground" | "muted" | "danger";
  /** For moving VoiceOver's focus to it (`focusOn`). */
  ref?: Ref<TextInstance>;
}

/** Text in a type style and a palette colour. It always scales with the phone's text size. */
export function AppText({ variant = "body", tone = "foreground", style, ref, ...rest }: Props) {
  const palette = usePalette();
  return <Text ref={ref} {...rest} style={[type[variant], { color: palette[tone] }, style]} />;
}

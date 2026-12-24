import type { ReactNode, Ref } from "react";
import { Text, type TextInstance, type TextProps } from "react-native";
import { usePalette } from "~/theme/palette";
import { displayFont, fonts, type } from "~/theme/tokens";
import { displayRuns } from "./display-runs";

export type TextStyleName = keyof typeof type;

interface Props extends TextProps {
  variant?: TextStyleName;
  tone?: "foreground" | "muted" | "danger";
  /** For moving VoiceOver's focus to it (`focusOn`). */
  ref?: Ref<TextInstance>;
}

/**
 * Text in a type style and a palette colour. It always scales with the phone's text size. In a Bootzy style, any
 * character Bootzy lacks is set in Instrument Sans Bold, in its own run (ui/display-runs.ts).
 */
export function AppText({ variant = "body", tone = "foreground", style, ref, children, ...rest }: Props) {
  const palette = usePalette();
  return (
    <Text ref={ref} {...rest} style={[type[variant], { color: palette[tone] }, style]}>
      {type[variant].fontFamily === displayFont ? withFallback(children) : children}
    </Text>
  );
}

function withFallback(children: ReactNode): ReactNode {
  if (typeof children !== "string") return children;
  const runs = displayRuns(children);
  if (runs.every((run) => run.bootzy)) return children;
  return runs.map((run, at) =>
    run.bootzy ? (
      run.text
    ) : (
      <Text key={at} style={{ fontFamily: fonts.bold }}>
        {run.text}
      </Text>
    ),
  );
}

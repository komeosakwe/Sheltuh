import { useMemo } from "react";
import { StyleSheet, Text, View, type TextStyle } from "react-native";
import { usePalette } from "~/theme/palette";
import { figma, fonts, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { useOpenLink } from "./open-link";
import { paragraphSegments, paragraphsOf, type TextSegment } from "./text-links";

/**
 * A run's look. Bold and italic as the host wrote them; their underline is a double line (the web's
 * UNDERLINE_CLASS), so it doesn't read as a link (links are a single line). Android draws a single line for both.
 */
function runStyle(segment: TextSegment): TextStyle {
  return {
    ...(segment.bold ? { fontFamily: fonts.bold } : null),
    ...(segment.italic ? { fontStyle: "italic" as const } : null),
    ...(segment.underline ? { textDecorationLine: "underline" as const, textDecorationStyle: "double" as const } : null),
  };
}

/**
 * A host's text (an event's About, a host's bio; docs/design/app-fan-b1.md §6.3 item 7): paragraphs 16 apart, with
 * the host's bold, italic and underline (the web's formatRuns), never parsed as anything but text. Its https
 * addresses are links that open in the in-app browser; anything else stays plain text. `soft`: the event page's
 * About in App v8 (E1: 16 regular, light grey; E2 and G1 `muted`). `lines`: only its start, cut at that many lines of the first paragraph.
 */
export function AboutText({ text, soft, lines }: { text: string; soft?: "light" | "muted"; lines?: number }) {
  const palette = usePalette();
  const { open, error } = useOpenLink();
  // Parsed once per text, not on every render (a failed link's message re-renders this).
  const paragraphs = useMemo(() => paragraphsOf(text).map(paragraphSegments), [text]);
  return (
    <View style={styles.column}>
      {(lines === undefined ? paragraphs : paragraphs.slice(0, 1)).map((segments, index) => (
        // `soft`: links stay white.
        <AppText key={index} variant={soft ? "fBodyM" : "body"} numberOfLines={lines} style={soft === "light" ? styles.soft : soft ? { color: palette.muted } : undefined}>
          {segments.map(({ href, ...segment }, at) =>
            href ? (
              <Text
                key={at}
                accessibilityRole="link"
                accessibilityHint="Opens in a browser"
                onPress={() => open(href)}
                style={[runStyle(segment), styles.link, { color: palette.foreground }]}
              >
                {segment.text}
              </Text>
            ) : (
              <Text key={at} style={runStyle(segment)}>
                {segment.text}
              </Text>
            ),
          )}
        </AppText>
      ))}
      {error ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  column: { rowGap: space(2) },
  soft: { color: figma.soft },
  link: { textDecorationLine: "underline", textDecorationStyle: "solid" },
});

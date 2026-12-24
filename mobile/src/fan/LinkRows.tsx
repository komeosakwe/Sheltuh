import { Pressable, StyleSheet, View } from "react-native";
import { figma, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import type { HostLink } from "./HostSections";
import { useLargeText } from "./large-text";
import { useOpenLink } from "./open-link";

/**
 * Links on the event page, a ruled row each: the name, and where it goes (its site or handle, mono) at the right, or
 * under the name at large text or where there's no room. Each opens in the in-app browser; one that won't is shown and said.
 */
export function LinkRows({ links }: { links: readonly HostLink[] }) {
  const { open, error } = useOpenLink();
  return (
    <View>
      <RuledRows>
        {links.map((link, index) => (
          <Pressable
            key={`${index}-${link.url}`}
            accessibilityRole="link"
            accessibilityLabel={link.detail ? `${link.label}: ${link.detail}` : link.label}
            accessibilityHint="Opens in a browser"
            onPress={() => open(link.url)}
            style={({ pressed }) => pressed && styles.pressed}
          >
            <RowText name={link.label} detail={link.detail} />
          </Pressable>
        ))}
      </RuledRows>
      {error ? (
        <AppText variant="fBodyS" tone="danger" accessibilityRole="alert" style={styles.error}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

/** Rows between hairlines (App v8's border/subtle), one over the first too. */
export function RuledRows({ children }: { children: React.ReactNode }) {
  return <View style={styles.rows}>{children}</View>;
}

/** A row's words: the name, and a mono detail at the right. */
export function RowText({ name, detail }: { name: string; detail?: string | null }) {
  const large = useLargeText();
  return (
    <View testID="row-text" style={[styles.row, large && styles.stacked]}>
      <AppText variant="fBodyM" style={styles.name}>
        {name}
      </AppText>
      {detail ? (
        <AppText variant="fMono" tone="muted" style={styles.detail}>
          {detail}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { borderTopWidth: 1, borderTopColor: figma.line },
  row: {
    minHeight: TARGET_MIN,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space(2),
    rowGap: space(0.5),
    paddingVertical: space(1.5),
    borderBottomWidth: 1,
    borderBottomColor: figma.line,
  },
  stacked: { flexDirection: "column", flexWrap: "nowrap", alignItems: "flex-start", justifyContent: "center" },
  name: { maxWidth: "100%" },
  detail: { maxWidth: "100%" },
  error: { marginTop: space(1) },
  pressed: { opacity: 0.6 },
});

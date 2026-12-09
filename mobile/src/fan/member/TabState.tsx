import type { ReactNode, Ref } from "react";
import { StyleSheet, View, type TextInstance } from "react-native";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";

/**
 * A tab's state block (docs/design/app-fan-b1.md §6.8, §6.9): a `heading` with the header role, its line (`body`,
 * `muted`) 8 below, anything more under it, then its actions 24 below. `compact` (Me's account block): the line in
 * `bodyS` and the actions 16 below. `titleRef`: for moving screen-reader focus to the heading. `alert` (an error): the
 * heading and line are said as soon as it shows.
 */
export function TabState({
  title,
  body,
  extra,
  actions,
  compact = false,
  titleRef,
  alert = false,
}: {
  title: string;
  body?: string;
  extra?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
  titleRef?: Ref<TextInstance>;
  alert?: boolean;
}) {
  useAnnouncement(alert ? [title, body].filter(Boolean).join(". ") : null);
  return (
    <View accessibilityLiveRegion={alert ? "assertive" : undefined} accessibilityRole={alert ? "alert" : undefined}>
      <AppText ref={titleRef} variant="heading" accessibilityRole="header">
        {title}
      </AppText>
      {body ? (
        <AppText variant={compact ? "bodyS" : "body"} tone="muted" style={styles.body}>
          {body}
        </AppText>
      ) : null}
      {extra}
      {actions ? <View style={compact ? styles.compactActions : styles.actions}>{actions}</View> : null}
    </View>
  );
}

/** Two static bars while a tab's state is read (§6.9's placeholder), said as `label`, busy. */
export function TabPlaceholder({ label }: { label: string }) {
  const palette = usePalette();
  const bar = (height: number, width: `${number}%`) => <View style={{ height, width, borderRadius: radius.control, backgroundColor: palette.surface }} />;
  return (
    <View accessible accessibilityLabel={label} accessibilityState={{ busy: true }} style={styles.placeholder}>
      {bar(26, "70%")}
      {bar(20, "90%")}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { marginTop: space(1) },
  actions: { marginTop: space(3) },
  compactActions: { marginTop: space(2) },
  placeholder: { rowGap: space(1) },
});

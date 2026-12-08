import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";

/**
 * A tab's state block (docs/design/app-fan-b1.md §6.8, §6.9): a `heading` with the header role, its line (`body`,
 * `muted`) 8 below, anything more under it, then its actions 24 below. `compact` (Me's account block): the line in
 * `bodyS` and the actions 16 below.
 */
export function TabState({
  title,
  body,
  extra,
  actions,
  compact = false,
}: {
  title: string;
  body?: string;
  extra?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
}) {
  return (
    <View>
      <AppText variant="heading" accessibilityRole="header">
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

const styles = StyleSheet.create({
  body: { marginTop: space(1) },
  actions: { marginTop: space(3) },
  compactActions: { marginTop: space(2) },
});

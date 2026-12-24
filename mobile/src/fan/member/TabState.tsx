import type { ReactNode, Ref } from "react";
import { StyleSheet, View, type TextInstance } from "react-native";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { EmptyState } from "~/ui/EmptyState";
import type { IconName } from "~/ui/Icon";

/**
 * A tab's state block: App v8's empty state (EmptyState, M1 to M10: centred, an optional icon box, the title, its
 * line, anything more, then its actions). `compact` (Me's account block): left-aligned, a `heading`, its line in
 * `bodyS` 8 below and the actions 16 below. `titleRef`: for moving screen-reader focus to the heading. `alert` (an error): the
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
  icon,
}: {
  title: string;
  body?: string;
  extra?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
  titleRef?: Ref<TextInstance>;
  alert?: boolean;
  icon?: IconName;
}) {
  if (!compact) {
    return <EmptyState icon={icon ?? (alert ? "alert" : undefined)} title={title} body={body} extra={extra} actions={actions} titleRef={titleRef} alert={alert} />;
  }
  return <CompactState title={title} body={body} extra={extra} actions={actions} titleRef={titleRef} alert={alert} />;
}

function CompactState({
  title,
  body,
  extra,
  actions,
  titleRef,
  alert,
}: {
  title: string;
  body?: string;
  extra?: ReactNode;
  actions?: ReactNode;
  titleRef?: Ref<TextInstance>;
  alert: boolean;
}) {
  useAnnouncement(alert ? [title, body].filter(Boolean).join(". ") : null);
  return (
    <View accessibilityLiveRegion={alert ? "assertive" : undefined} accessibilityRole={alert ? "alert" : undefined}>
      <AppText ref={titleRef} variant="heading" accessibilityRole="header">
        {title}
      </AppText>
      {body ? (
        <AppText variant="bodyS" tone="muted" style={styles.body}>
          {body}
        </AppText>
      ) : null}
      {extra}
      {actions ? <View style={styles.compactActions}>{actions}</View> : null}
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
  compactActions: { marginTop: space(2) },
  placeholder: { rowGap: space(1) },
});

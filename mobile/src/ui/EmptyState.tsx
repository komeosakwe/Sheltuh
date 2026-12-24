import type { ReactNode, Ref } from "react";
import { StyleSheet, View, type TextInstance } from "react-native";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { useAnnouncement } from "./announce";
import { AppText } from "./AppText";
import { DotMotif } from "./Dots";
import { Icon, type IconName } from "./Icon";

/** App v8's icon box: #1f1f1f with the subtle #333 stroke. */
const ICON_BOX = { fill: "#1f1f1f", stroke: "#333333" } as const;

/**
 * App v8's `App / Empty state` (M1 to M10, S2): centred, 32 above and below; a 48 icon box (radius 8, a 20 icon),
 * 24 to the title (18 bold), 8 to its line or two (14, muted), 24 to the one next step (a 40 outline button, hugging
 * its label). `alert` (an error): the title and line are said as soon as it shows.
 */
export function EmptyState({
  icon,
  dots = false,
  title,
  body,
  extra,
  actions,
  titleRef,
  alert = false,
}: {
  icon?: IconName;
  /** The two dots over the title instead of an icon (M4). */
  dots?: boolean;
  title: string;
  body?: string;
  extra?: ReactNode;
  actions?: ReactNode;
  titleRef?: Ref<TextInstance>;
  alert?: boolean;
}) {
  const palette = usePalette();
  useAnnouncement(alert ? [title, body].filter(Boolean).join(". ") : null);
  return (
    <View style={styles.box} accessibilityLiveRegion={alert ? "assertive" : "polite"} accessibilityRole={alert ? "alert" : undefined}>
      {icon ? (
        <View style={styles.iconBox} accessible={false} importantForAccessibility="no-hide-descendants">
          <Icon name={icon} size={20} color={palette.foreground} />
        </View>
      ) : null}
      {dots ? (
        <View style={styles.dots}>
          <DotMotif width={32} />
        </View>
      ) : null}
      <AppText ref={titleRef} variant="fH4" accessibilityRole="header" style={styles.centre}>
        {title}
      </AppText>
      {body ? (
        <AppText variant="fBodyS" tone="muted" style={[styles.centre, styles.body]}>
          {body}
        </AppText>
      ) : null}
      {extra}
      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: "center", rowGap: space(1), paddingVertical: space(4) },
  iconBox: {
    width: 48,
    height: 48,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: ICON_BOX.stroke,
    backgroundColor: ICON_BOX.fill,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: space(2),
  },
  // M4: the dots 121 under the shelves; the words in a 290 column.
  dots: { marginTop: 52, marginBottom: space(2) },
  body: { maxWidth: 290 },
  centre: { textAlign: "center" },
  actions: { marginTop: space(2), alignItems: "center", rowGap: space(1), alignSelf: "stretch" },
});

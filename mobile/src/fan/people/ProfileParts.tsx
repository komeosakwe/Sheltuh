import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { brand, dark, figma, space } from "~/theme/tokens";
import { usePalette } from "~/theme/palette";
import { AppText } from "~/ui/AppText";
import { DotMotif } from "~/ui/Dots";
import { Icon } from "~/ui/Icon";
import { topBarTop } from "~/ui/Screen";

/** The parts App v8's profiles share: the account's own (F1), another member's (U1) and Edit profile's cover (F2). */

export interface ProfileStat {
  value: number;
  label: string;
  /** Opens the list it counts (Me's followers and following). */
  onPress?: () => void;
}

/**
 * The cover: a banner 192 tall right under the status bar (the raised grey: there's no banner photo in the API), its buttons over it
 * at 50 from the top, the 88 photo 36 over its bottom edge with a 4pt black ring, and beside the photo its numbers
 * (each over its name in mono) and one button at the right.
 */
export function ProfileCover({
  photo,
  stats = [],
  onBack,
  more,
  action,
  dots = false,
  underHeader = false,
}: {
  photo: ReactNode;
  stats?: readonly ProfileStat[];
  /** The banner's left button. */
  onBack?: ReactNode;
  /** The banner's right button (⋯). */
  more?: ReactNode;
  /** Beside the photo, at the right: Follow, or Edit profile's Change photo. */
  action?: ReactNode;
  /** The two dots at the banner's bottom right (U1, a member without a banner). */
  dots?: boolean;
  /** Under a page's own header (F2): no status bar to clear, no buttons on it. */
  underHeader?: boolean;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={underHeader ? null : { paddingTop: topBarTop(insets.top) - 6 }}>
      <View style={styles.banner}>
        {onBack || more ? (
          <View style={[styles.controls, { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}>
            {onBack ?? <View />}
            {more}
          </View>
        ) : null}
        {dots ? (
          <View style={styles.dots}>
            <DotMotif />
          </View>
        ) : null}
      </View>
      <View style={[styles.beside, underHeader && styles.besideButtons]}>
        <View style={styles.stats}>
          {stats.map((stat) => (
            <Stat key={stat.label} stat={stat} />
          ))}
        </View>
        {action}
      </View>
      <View style={styles.photo}>{photo}</View>
    </View>
  );
}

function Stat({ stat: { value, label, onPress } }: { stat: ProfileStat }) {
  const words = (
    <>
      <AppText variant="fBodyMStrong">{value.toLocaleString("en-AU")}</AppText>
      <AppText variant="fMonoRegular" tone="muted">
        {label}
      </AppText>
    </>
  );
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={`${value} ${label}`}>
        {words}
      </View>
    );
  }
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={`${value} ${label}`} hitSlop={space(1)} onPress={onPress} style={({ pressed }) => pressed && styles.pressed}>
      {words}
    </Pressable>
  );
}

/** A profile's link out (`App / Profile link`): its name and the arrow that says it leaves Sheltüh. */
export function ProfileLink({ label, name, onPress }: { label: string; name: string; onPress: () => void }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={name}
      accessibilityHint="Opens in the app"
      hitSlop={LINK_SLOP}
      onPress={onPress}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      <AppText variant="fBodySStrong">{label}</AppText>
      <View style={styles.arrow}>
        <Icon name="external" size={18} color={palette.foreground} />
      </View>
    </Pressable>
  );
}

export interface ProfileTab<T extends string> {
  value: T;
  label: string;
}

/**
 * The profile's tabs (F1 Tickets and Been to, U1 Going and Been to): half the screen each, the name centred, a line under both and a 2pt orange one under
 * the tab that's open. `tall`: 50 rather than 34 (U1).
 */
export function ProfileTabs<T extends string>({
  tabs,
  selected,
  onSelect,
  tall = false,
}: {
  tabs: readonly ProfileTab<T>[];
  selected: T;
  onSelect: (tab: T) => void;
  tall?: boolean;
}) {
  return (
    <View accessibilityRole="tablist" style={styles.tabs}>
      {tabs.map((tab) => {
        const open = tab.value === selected;
        return (
          <Pressable
            key={tab.value}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: open }}
            hitSlop={{ top: 8, bottom: 8 }}
            onPress={() => onSelect(tab.value)}
            style={[styles.tab, tall && styles.tallTab]}
          >
            <AppText variant="fLabel" tone={open ? undefined : "muted"}>
              {tab.label}
            </AppText>
            <View style={[styles.underline, open && styles.open]} />
          </Pressable>
        );
      })}
    </View>
  );
}

const LINK_SLOP = { top: 15, bottom: 15, left: 8, right: 8 };

const styles = StyleSheet.create({
  banner: { height: 192, backgroundColor: figma.raised },
  controls: { paddingTop: space(1), flexDirection: "row", justifyContent: "space-between" },
  dots: { position: "absolute", right: space(2), bottom: 0 },
  // The numbers start at 120 (16, the 88 photo, 16), 15 under the banner; the cover ends 55 under it.
  beside: { minHeight: 55, flexDirection: "row", alignItems: "center", columnGap: space(1), paddingTop: 15, paddingLeft: 120, paddingRight: space(2), paddingBottom: 3 },
  // F2: the buttons end level with the photo.
  besideButtons: { paddingTop: 20, paddingBottom: 3 },
  stats: { flex: 1, flexDirection: "row", flexWrap: "wrap", columnGap: space(2) },
  // The 88 photo, 16 in, 36 over the banner's edge, in its 4pt black ring.
  photo: { position: "absolute", left: 12, bottom: -1, padding: 4, borderRadius: 20, backgroundColor: dark.background },
  link: { flexDirection: "row", alignItems: "center" },
  // The drawing has its own margin: 3 from the word to the arrow itself.
  arrow: { marginLeft: -1, marginRight: -4 },
  pressed: { opacity: 0.7 },
  tabs: { flexDirection: "row", borderBottomWidth: 0 },
  tab: { flex: 1, maxWidth: "50%", minHeight: 34, alignItems: "center", paddingVertical: space(1), paddingBottom: 10 },
  tallTab: { minHeight: 50, paddingTop: space(2), paddingBottom: 18 },
  underline: { position: "absolute", left: 0, right: 0, bottom: 1, height: 1, backgroundColor: figma.line },
  open: { bottom: 0, height: 2, backgroundColor: brand.signal },
});

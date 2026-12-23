import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MEMBER_INTERESTS, type ProfileExtras } from "~/shared";
import { brand, dark, figma, radius, space } from "~/theme/tokens";
import { usePalette } from "~/theme/palette";
import { AppText } from "~/ui/AppText";
import { DotMotif } from "~/ui/Dots";
import { Icon } from "~/ui/Icon";
import { topBarTop } from "~/ui/Screen";
import { MemberCover } from "./MemberPhoto";

/** The parts App v8's profiles share: the account's own (F1), another member's (U1) and Edit profile's cover (F2). */

export interface ProfileStat {
  value: number;
  label: string;
  /** Opens the list it counts (Me's followers and following). */
  onPress?: () => void;
}

/**
 * The cover: a banner 192 tall right under the status bar (their cover photo, or the raised grey), its buttons over it
 * at 50 from the top, the 88 photo 36 over its bottom edge with a 4pt black ring, and beside the photo its numbers
 * (each over its name in mono) and one button at the right.
 */
export function ProfileCover({
  cover,
  photo,
  stats = [],
  onBack,
  more,
  action,
  dots = false,
  underHeader = false,
}: {
  /** Whose cover: nothing drawn without one. */
  cover?: Pick<ProfileExtras, "coverUrl" | "coverSmallUrl"> | null;
  photo: ReactNode;
  stats?: readonly ProfileStat[];
  /** The banner's left button. */
  onBack?: ReactNode;
  /** The banner's right button (⋯). */
  more?: ReactNode;
  /** Beside the photo, at the right: Follow, or Edit profile's Change photo and Change cover (which wrap at 320 and at large text). */
  action?: ReactNode;
  /** The two dots at the banner's bottom right (U1, a member without a banner). */
  dots?: boolean;
  /** Under a page's own header (F2): no status bar to clear, no buttons on it. */
  underHeader?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const top = underHeader ? 0 : topBarTop(insets.top) - 6;
  return (
    <View style={{ paddingTop: top }}>
      <View style={styles.banner}>
        <MemberCover large={cover?.coverUrl} small={cover?.coverSmallUrl} />
        {onBack || more ? (
          <View style={[styles.controls, { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}>
            {onBack ?? <View />}
            {more}
          </View>
        ) : null}
        {dots && !cover?.coverUrl ? (
          <View style={styles.dots}>
            <DotMotif />
          </View>
        ) : null}
      </View>
      <View style={[styles.beside, underHeader && styles.besideButtons]}>
        {/* Edit profile has no numbers: its buttons get the whole row. */}
        {underHeader ? null : (
          <View style={styles.stats}>
            {stats.map((stat) => (
              <Stat key={stat.label} stat={stat} />
            ))}
          </View>
        )}
        {action}
      </View>
      <View style={[styles.photo, { top: top + 152 }]}>{photo}</View>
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

/**
 * A profile's links (`App / Profile link`): Instagram, Spotify, then the member's others under their site's own name,
 * each with the arrow that says it leaves Sheltüh. `onOpen` is useOpenLink's, with openOutside.
 */
export function ProfileLinks({ instagramHandle, spotifyUrl, links = [], onOpen }: { instagramHandle?: string; onOpen: (url: string) => void } & Pick<ProfileExtras, "spotifyUrl" | "links">) {
  if (!instagramHandle && !spotifyUrl && links.length === 0) return null;
  return (
    <View style={styles.links}>
      {instagramHandle ? (
        <ProfileLink label="Instagram" name={`@${instagramHandle} on Instagram`} onPress={() => onOpen(`https://www.instagram.com/${encodeURIComponent(instagramHandle)}/`)} />
      ) : null}
      {spotifyUrl ? <ProfileLink label="Spotify" onPress={() => onOpen(spotifyUrl)} /> : null}
      {links.map((link) => (
        <ProfileLink key={link.url} label={link.label} onPress={() => onOpen(link.url)} />
      ))}
    </View>
  );
}

function ProfileLink({ label, name = label, onPress }: { label: string; name?: string; onPress: () => void }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={name}
      accessibilityHint="Opens outside Sheltüh"
      hitSlop={LINK_SLOP}
      onPress={onPress}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      <AppText variant="fBodySStrong" style={styles.linkLabel}>
        {label}
      </AppText>
      <View style={styles.arrow}>
        <Icon name="external" size={18} color={palette.foreground} />
      </View>
    </Pressable>
  );
}

/** A profile's interests (F1, U1), in the order they were picked. One this app doesn't know yet is left out. */
export function InterestTags({ interests = [] }: Pick<ProfileExtras, "interests">) {
  const labels = interests.flatMap((id) => MEMBER_INTERESTS.find((interest) => interest.id === id)?.label ?? []);
  if (labels.length === 0) return null;
  return (
    <View accessible accessibilityLabel={`Interests: ${labels.join(", ")}`} style={styles.tags}>
      {labels.map((label) => (
        <View key={label} style={styles.tag}>
          <AppText variant="fLabel">{label}</AppText>
        </View>
      ))}
    </View>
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
  photo: { position: "absolute", left: 12, padding: 4, borderRadius: 20, backgroundColor: dark.background },
  links: { flexDirection: "row", flexWrap: "wrap", columnGap: space(2), rowGap: space(1) },
  link: { flexDirection: "row", alignItems: "center", maxWidth: "100%" },
  linkLabel: { flexShrink: 1 },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: space(1) },
  tag: { minHeight: 24, justifyContent: "center", paddingHorizontal: space(1), paddingVertical: 2, borderRadius: radius.control, backgroundColor: figma.raised },
  // The drawing has its own margin: 3 from the word to the arrow itself.
  arrow: { marginLeft: -1, marginRight: -4 },
  pressed: { opacity: 0.7 },
  tabs: { flexDirection: "row", borderBottomWidth: 0 },
  tab: { flex: 1, maxWidth: "50%", minHeight: 34, alignItems: "center", paddingVertical: space(1), paddingBottom: 10 },
  tallTab: { minHeight: 50, paddingTop: space(2), paddingBottom: 18 },
  underline: { position: "absolute", left: 0, right: 0, bottom: 1, height: 1, backgroundColor: figma.line },
  open: { bottom: 0, height: 2, backgroundColor: brand.signal },
});

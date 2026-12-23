import type { ComponentProps, ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { hasEnded, type SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { figma, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { feedGoingCount } from "./card-labels";
import { EventImage } from "./EventImage";
import { tileMetaLine } from "./figma-labels";
import { HostLogo } from "./HostLogo";
import { useMember } from "./member/MemberProvider";
import { SaveButton } from "./SaveButton";

interface Props {
  event: SheltuhEvent;
  imageUri: string | undefined;
  logoUri: string | undefined;
  now: Date;
  onPress: () => void;
  /** On Saved: a grey outline heart; unsaved there, the tile fades until the list is next read. */
  listed?: boolean;
}

/**
 * App v8's `Event tile` (Saved's grid S1, a person's plans U1): the raised card, radius 8, 171 by 220 at a 390 width:
 * the photo (171 by 144); under it, 8 in, the title (16 medium, one line), the date and suburb (mono, muted), then the
 * foot, 16 tall: the host's logo and name and the Save heart. The tile is one link; Save is its own button beside it in the
 * reading order.
 */
export function EventTile({ event, imageUri, logoUri, now, onPress, listed = false }: Props) {
  const { isSaved } = useMember();
  const palette = usePalette();
  const meta = tileMetaLine(event, now);
  const host = event.organiserName.trim();
  const going = feedGoingCount(event);
  return (
    <TileCard
      faded={listed && !isSaved(event.id)}
      event={event}
      imageUri={imageUri}
      dimmed={hasEnded(event, now)}
      title={event.title}
      meta={meta}
      // The going count isn't drawn (S1), but it's still said.
      label={[event.title, meta, host, going !== null ? `${going} going` : null].filter(Boolean).join(", ")}
      onPress={onPress}
      foot={
        <>
          {host ? <HostLogo name={host} uri={logoUri} size={16} /> : null}
          <AppText variant="fBodyXS" numberOfLines={1} style={[styles.hostName, { color: palette.muted }]}>
            {host}
          </AppText>
        </>
      }
      save={<SaveButton listed={listed} compact={16} eventId={event.id} title={event.title} />}
    />
  );
}

/** The tile itself: the event page's own (EventTile), or a ticket's in Been to (G3), which has no host or Save. */
export function TileCard({
  event,
  imageUri,
  dimmed,
  title,
  meta,
  label,
  hint,
  foot,
  save,
  faded = false,
  onPress,
}: {
  event: ComponentProps<typeof EventImage>["event"];
  imageUri: string | undefined;
  dimmed: boolean;
  title: string;
  meta: string;
  label: string;
  hint?: string;
  foot?: ReactNode;
  save?: ReactNode;
  faded?: boolean;
  onPress: () => void;
}) {
  return (
    <View testID="event-tile" style={[styles.tile, { backgroundColor: figma.raised }, faded && styles.faded]}>
      <Pressable accessibilityRole="link" accessibilityLabel={label} accessibilityHint={hint} onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.85 }}>
        <EventImage event={event} uri={imageUri} aspect={171 / 144} radius={0} dimmed={dimmed} />
        <View style={styles.text}>
          <AppText variant="fBodyMStrong" numberOfLines={1}>
            {title}
          </AppText>
          <AppText variant="fMono" tone="muted" numberOfLines={1}>
            {meta}
          </AppText>
          <View style={[styles.foot, save ? styles.footWithSave : null]}>{foot}</View>
        </View>
      </Pressable>
      {save ? <View style={styles.save}>{save}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { flex: 1, borderRadius: radius.control, overflow: "hidden" },
  faded: { opacity: 0.5 },
  text: { padding: space(1) },
  foot: { minHeight: 16, flexDirection: "row", alignItems: "center", columnGap: space(1), marginTop: 7 },
  footWithSave: { paddingRight: space(3) },
  hostName: { flex: 1 },
  save: { position: "absolute", bottom: space(1), right: space(1) },
});

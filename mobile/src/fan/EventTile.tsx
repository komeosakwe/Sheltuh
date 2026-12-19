import { Pressable, StyleSheet, View } from "react-native";
import { hasEnded, type SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { figma, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { feedGoingCount } from "./card-labels";
import { EventImage } from "./EventImage";
import { tileMetaLine } from "./figma-labels";
import { HostLogo } from "./HostLogo";
import { SaveButton } from "./SaveButton";

interface Props {
  event: SheltuhEvent;
  imageUri: string | undefined;
  logoUri: string | undefined;
  now: Date;
  onPress: () => void;
}

/**
 * App v8's `Event tile` (Saved's grid, S1): the raised card, radius 8; the photo (171 by 144 at a 390 width) with
 * its Save, a 32 glass square, 8 in from the top right; under it, 8 in, the title (16 medium, one line), the date and
 * suburb (mono, muted), and the host row: a 24 logo, the host's name (14, muted) and the going count (3 or more).
 * The tile is one link; Save is its own button beside it in the reading order.
 */
export function EventTile({ event, imageUri, logoUri, now, onPress }: Props) {
  const palette = usePalette();
  const meta = tileMetaLine(event, now);
  const host = event.organiserName.trim();
  const going = feedGoingCount(event);
  return (
    <View style={[styles.tile, { backgroundColor: figma.raised }]}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={[event.title, meta, host, going !== null ? `${going} going` : null].filter(Boolean).join(", ")}
        onPress={onPress}
        style={({ pressed }) => pressed && { opacity: 0.85 }}
      >
        <EventImage event={event} uri={imageUri} aspect={171 / 144} radius={0} dimmed={hasEnded(event, now)} />
        <View style={styles.text}>
          <AppText variant="fBodyMStrong" numberOfLines={1}>
            {event.title}
          </AppText>
          <AppText variant="fMono" tone="muted" numberOfLines={1}>
            {meta}
          </AppText>
          {host || going !== null ? (
            <View style={styles.hostRow}>
              {host ? <HostLogo name={host} uri={logoUri} size={24} /> : null}
              <AppText variant="fBodyS" numberOfLines={1} style={[styles.hostName, { color: palette.muted }]}>
                {host}
              </AppText>
              {going !== null ? (
                <View style={styles.going}>
                  <Icon name="account" size={16} color={palette.muted} />
                  <AppText variant="fMono" tone="muted">
                    {going.toLocaleString("en-AU")}
                  </AppText>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </Pressable>
      <View style={styles.save}>
        <SaveButton eventId={event.id} title={event.title} glass={32} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { flex: 1, borderRadius: radius.control, overflow: "hidden" },
  text: { padding: space(1), rowGap: space(0.5) },
  hostRow: { flexDirection: "row", alignItems: "center", columnGap: space(1), paddingTop: space(0.5) },
  hostName: { flex: 1 },
  going: { flexDirection: "row", alignItems: "center", columnGap: space(0.5) },
  save: { position: "absolute", top: space(1), right: space(1) },
});
